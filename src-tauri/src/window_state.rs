//! Main-window geometry is native UI state, independent of workspace drafts.
use serde::{Deserialize, Serialize};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU64, Ordering},
};
use tauri::{LogicalSize, Manager, PhysicalPosition, WebviewWindow};

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
struct WindowPosition {
    // Physical virtual-desktop coordinates; monitors to the left/above can be negative.
    x: i32,
    y: i32,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
struct Geometry {
    version: u8,
    // Logical client-area dimensions: stable when monitor DPI changes.
    width: f64,
    height: f64,
    maximized: bool,
    // Optional so existing size-only window.json files remain compatible.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    position: Option<WindowPosition>,
}

impl Geometry {
    fn decode(text: &str) -> Option<Self> {
        let value: Self = serde_json::from_str(text).ok()?;
        (value.version == 1 && valid_dimension(value.width) && valid_dimension(value.height))
            .then_some(value)
    }

    fn update(
        &mut self,
        width: f64,
        height: f64,
        position: Option<WindowPosition>,
        minimized: bool,
        maximized: bool,
    ) {
        // Windows reports zero dimensions when minimized. Maximizing must not
        // overwrite the restored size with the monitor's dimensions either.
        if minimized {
            return;
        }
        self.maximized = maximized;
        if !maximized && valid_dimension(width) && valid_dimension(height) {
            self.width = width;
            self.height = height;
            if position.is_some() {
                self.position = position;
            }
        }
    }
}

fn valid_dimension(value: f64) -> bool {
    value.is_finite() && value > 0.0 && value <= 32768.0
}

fn fit(value: f64, minimum: f64, available: f64) -> f64 {
    value.clamp(minimum.min(available), available)
}

#[derive(Clone, Copy)]
struct WorkArea {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl WorkArea {
    fn of(monitor: &tauri::Monitor) -> Self {
        let area = monitor.work_area();
        Self {
            x: area.position.x as f64,
            y: area.position.y as f64,
            width: area.size.width as f64,
            height: area.size.height as f64,
        }
    }

    fn overlap(self, position: WindowPosition, width: f64, height: f64) -> f64 {
        let x = position.x as f64;
        let y = position.y as f64;
        ((x + width).min(self.x + self.width) - x.max(self.x)).max(0.0)
            * ((y + height).min(self.y + self.height) - y.max(self.y)).max(0.0)
    }

    fn constrain(self, position: WindowPosition, width: f64, height: f64) -> WindowPosition {
        WindowPosition {
            x: (position.x as f64)
                .clamp(self.x, self.x + (self.width - width).max(0.0))
                .round() as i32,
            y: (position.y as f64)
                .clamp(self.y, self.y + (self.height - height).max(0.0))
                .round() as i32,
        }
    }
}

/// Choose by overlap rather than screen number: enumeration order can change.
fn best_monitor(areas: impl Iterator<Item = (WorkArea, f64)>, size: Geometry) -> Option<usize> {
    let position = size.position?;
    let mut best = None;
    let mut largest = 0.0;
    for (index, (area, scale)) in areas.enumerate() {
        let overlap = area.overlap(position, size.width * scale, size.height * scale);
        if overlap > largest {
            best = Some(index);
            largest = overlap;
        }
    }
    best
}

#[derive(Default)]
pub(crate) struct WindowMemory {
    ready: AtomicBool,
    revision: AtomicU64,
    geometry: Mutex<Option<Geometry>>,
}

/// Called from show_ready_window's blocking worker, before exposing the window.
pub(crate) fn restore(window: &WebviewWindow) {
    if window.label() != "main" {
        return;
    }
    if let Err(error) = apply(window, false) {
        eprintln!("无法恢复窗口大小和位置: {error}");
    }
}

fn apply(window: &WebviewWindow, reset: bool) -> Result<(), String> {
    let memory = window.state::<Arc<WindowMemory>>();
    let mut current = memory.geometry.lock().map_err(|_| "窗口状态不可用")?;
    if memory.ready.load(Ordering::Acquire) && !reset {
        return Ok(());
    }
    // Reset shares startup's monitor/DPI handling. Ignore its programmatic
    // move/resize events and invalidate delayed writes of the previous layout.
    memory.ready.store(false, Ordering::Release);
    memory.revision.fetch_add(1, Ordering::AcqRel);
    let result = (|| -> Result<(), String> {
        if reset {
            if window.is_fullscreen().map_err(|e| e.to_string())? {
                window.set_fullscreen(false).map_err(|e| e.to_string())?;
            }
            window.unmaximize().map_err(|e| e.to_string())?;
            window.unminimize().map_err(|e| e.to_string())?;
        }
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        let inner = window.inner_size().map_err(|e| e.to_string())?;
        let mut fallback = Geometry {
            version: 1,
            width: inner.width as f64 / scale,
            height: inner.height as f64 / scale,
            maximized: false,
            position: None,
        };
        if reset {
            // Keep the defaults in tauri.conf.json as the single source of truth.
            let config = window
                .app_handle()
                .config()
                .app
                .windows
                .iter()
                .find(|config| config.label == "main")
                .ok_or("找不到主窗口默认配置")?;
            fallback.width = config.width;
            fallback.height = config.height;
        }
        *current = Some(fallback);
        // Reset must work even when the previous preference file is malformed.
        let saved = if reset {
            None
        } else {
            match crate::app_storage::read_window_preferences()? {
                Some(text) => Some(Geometry::decode(&text).ok_or("窗口配置无效, 使用默认大小")?),
                None => None,
            }
        };
        let mut size = saved.unwrap_or(fallback);
        let monitors = window.available_monitors().map_err(|e| e.to_string())?;
        let saved_monitor = best_monitor(
            monitors.iter().map(|m| (WorkArea::of(m), m.scale_factor())),
            size,
        );
        let monitor = match saved_monitor {
            Some(index) => Some(monitors[index].clone()),
            None => window
                .current_monitor()
                .map_err(|e| e.to_string())?
                .or(window.primary_monitor().map_err(|e| e.to_string())?),
        };
        // Move to the destination monitor before setting logical dimensions;
        // the OS must first apply that monitor's DPI to this hidden window.
        if saved_monitor.is_some() {
            if let Some(position) = size.position {
                window
                    .set_position(PhysicalPosition::new(position.x, position.y))
                    .map_err(|e| e.to_string())?;
            }
        } else {
            // Legacy size-only preferences, or a disconnected/off-screen monitor.
            size.position = None;
        }
        if let Some(monitor) = monitor.as_ref() {
            let scale = window.scale_factor().map_err(|e| e.to_string())?;
            let inner = window.inner_size().map_err(|e| e.to_string())?;
            let outer = window.outer_size().map_err(|e| e.to_string())?;
            let area = monitor.work_area();
            // Account for title bar and frame when fitting the client area.
            let available_width =
                ((area.size.width as f64 - outer.width.saturating_sub(inner.width) as f64) / scale)
                    .max(1.0);
            let available_height = ((area.size.height as f64
                - outer.height.saturating_sub(inner.height) as f64)
                / scale)
                .max(1.0);
            size.width = fit(size.width, 1024.0, available_width);
            size.height = fit(size.height, 700.0, available_height);
            window
                .set_min_size(Some(LogicalSize::new(
                    1024.0_f64.min(available_width),
                    700.0_f64.min(available_height),
                )))
                .map_err(|e| e.to_string())?;
        }
        *current = Some(size);
        window
            .set_size(LogicalSize::new(size.width, size.height))
            .map_err(|e| e.to_string())?;
        if let (Some(position), Some(monitor)) = (size.position, monitor.as_ref()) {
            let outer = window.outer_size().map_err(|e| e.to_string())?;
            let position =
                WorkArea::of(monitor).constrain(position, outer.width as f64, outer.height as f64);
            window
                .set_position(PhysicalPosition::new(position.x, position.y))
                .map_err(|e| e.to_string())?;
        } else {
            window.center().map_err(|e| e.to_string())?;
        }
        let position = window.outer_position().map_err(|e| e.to_string())?;
        size.position = Some(WindowPosition {
            x: position.x,
            y: position.y,
        });
        *current = Some(size);
        if size.maximized {
            window.maximize().map_err(|e| e.to_string())?;
        }
        Ok(())
    })();
    memory.ready.store(true, Ordering::Release);
    result
}

fn persist(
    window: &WebviewWindow,
    memory: &WindowMemory,
    revision: Option<u64>,
) -> Result<(), String> {
    let mut current = memory.geometry.lock().map_err(|_| "窗口状态不可用")?;
    if revision.is_some_and(|expected| expected != memory.revision.load(Ordering::Acquire)) {
        return Ok(());
    }
    if !memory.ready.load(Ordering::Acquire) || window.is_fullscreen().map_err(|e| e.to_string())? {
        return Ok(());
    }
    let Some(mut size) = *current else {
        return Ok(());
    };
    let minimized = window.is_minimized().map_err(|e| e.to_string())?;
    let maximized = window.is_maximized().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let inner = window.inner_size().map_err(|e| e.to_string())?;
    let position = if !minimized && !maximized {
        let position = window.outer_position().map_err(|e| e.to_string())?;
        Some(WindowPosition {
            x: position.x,
            y: position.y,
        })
    } else {
        None
    };
    size.update(
        inner.width as f64 / scale,
        inner.height as f64 / scale,
        position,
        minimized,
        maximized,
    );
    crate::app_storage::write_window_preferences(
        serde_json::to_string(&size).map_err(|e| e.to_string())?,
    )?;
    *current = Some(size);
    Ok(())
}

pub(crate) fn on_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != "main"
        || !matches!(
            event,
            tauri::WindowEvent::Resized(_)
                | tauri::WindowEvent::Moved(_)
                | tauri::WindowEvent::ScaleFactorChanged { .. }
        )
    {
        return;
    }
    let memory = window.state::<Arc<WindowMemory>>().inner().clone();
    if !memory.ready.load(Ordering::Acquire) {
        return;
    }
    let revision = memory.revision.fetch_add(1, Ordering::AcqRel) + 1;
    let app = window.app_handle().clone();
    // Never query or resize a native window in its synchronous event/IPC callback.
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        if revision != memory.revision.load(Ordering::Acquire) {
            return;
        }
        tauri::async_runtime::spawn_blocking(move || {
            if let Some(window) = app.get_webview_window("main") {
                if let Err(error) = persist(&window, &memory, Some(revision)) {
                    eprintln!("无法保存窗口大小和位置: {error}");
                }
            }
        })
        .await
        .ok();
    });
}

/// Flush immediately before the frontend destroys the main window (after its
/// unsaved-changes guard). Invalidates any delayed resize/move write.
#[tauri::command]
pub(crate) async fn remember_main_window_size(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅主窗口可以保存窗口大小".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let memory = window.state::<Arc<WindowMemory>>();
        memory.revision.fetch_add(1, Ordering::AcqRel);
        persist(&window, &memory, None)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn reset_main_window_geometry(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅主窗口可以恢复窗口大小和位置".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        apply(&window, true)?;
        let memory = window.state::<Arc<WindowMemory>>();
        memory.revision.fetch_add(1, Ordering::AcqRel);
        persist(&window, &memory, None)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn normal() -> Geometry {
        Geometry {
            version: 1,
            width: 1200.0,
            height: 800.0,
            maximized: false,
            position: Some(WindowPosition { x: 100, y: 80 }),
        }
    }

    #[test]
    fn optional_preference_rejects_bad_or_future_data() {
        for value in [
            "broken",
            "{}",
            r#"{"version":2,"width":1200,"height":800,"maximized":false}"#,
            r#"{"version":1,"width":0,"height":800,"maximized":false}"#,
            r#"{"version":1,"width":9999999,"height":800,"maximized":false}"#,
        ] {
            assert!(Geometry::decode(value).is_none());
        }
        assert_eq!(
            Geometry::decode(&serde_json::to_string(&normal()).unwrap()),
            Some(normal())
        );
        // Upgrade existing preferences without discarding the user's dimensions.
        let legacy =
            Geometry::decode(r#"{"version":1,"width":1300,"height":850,"maximized":true}"#)
                .unwrap();
        assert_eq!(
            (
                legacy.width,
                legacy.height,
                legacy.maximized,
                legacy.position
            ),
            (1300.0, 850.0, true, None)
        );
    }

    #[test]
    fn minimize_and_maximize_preserve_restored_size() {
        let mut value = normal();
        value.update(
            1920.0,
            1080.0,
            Some(WindowPosition { x: 0, y: 0 }),
            false,
            true,
        );
        assert_eq!(
            (value.width, value.height, value.maximized),
            (1200.0, 800.0, true)
        );
        value.update(
            0.0,
            0.0,
            Some(WindowPosition {
                x: -32000,
                y: -32000,
            }),
            true,
            false,
        );
        assert!(value.maximized);
        assert_eq!(value.position, normal().position);
        value.update(
            1350.0,
            850.0,
            Some(WindowPosition { x: 200, y: 150 }),
            false,
            false,
        );
        assert_eq!(value.position, Some(WindowPosition { x: 200, y: 150 }));
        assert_eq!(
            (value.width, value.height, value.maximized),
            (1350.0, 850.0, false)
        );
    }

    #[test]
    fn fits_smaller_displays_and_keeps_logical_dimensions() {
        assert_eq!(fit(1800.0, 1024.0, 1280.0), 1280.0);
        assert_eq!(fit(1200.0, 1024.0, 900.0), 900.0);
        // A 1800x1200 physical client area at 150% scaling is 1200x800 logical.
        let mut value = normal();
        value.update(1800.0 / 1.5, 1200.0 / 1.5, normal().position, false, false);
        assert_eq!(value, normal());
    }

    #[test]
    fn restores_on_negative_coordinate_monitor_and_accounts_for_dpi() {
        let left = WorkArea {
            x: -2560.0,
            y: -200.0,
            width: 2560.0,
            height: 1400.0,
        };
        let primary = WorkArea {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1040.0,
        };
        let mut size = normal();
        size.position = Some(WindowPosition { x: -2400, y: -100 });
        assert_eq!(
            best_monitor([(primary, 1.0), (left, 1.5)].into_iter(), size),
            Some(1)
        );
        let position = size.position.unwrap();
        assert_eq!(left.constrain(position, 1800.0, 1200.0), position);
        assert_eq!(
            Geometry::decode(&serde_json::to_string(&size).unwrap()),
            Some(size)
        );

        // A window mostly on the right display belongs there even if its origin
        // was just outside the monitor. DPI affects its physical footprint.
        size.position = Some(WindowPosition { x: -100, y: 100 });
        assert_eq!(
            best_monitor([(left, 1.5), (primary, 1.0)].into_iter(), size),
            Some(1)
        );
    }

    #[test]
    fn disconnected_monitor_falls_back_and_partially_visible_windows_are_constrained() {
        let area = WorkArea {
            x: 0.0,
            y: 40.0,
            width: 1920.0,
            height: 1040.0,
        };
        let mut size = normal();
        size.position = Some(WindowPosition { x: 4000, y: 200 });
        assert_eq!(best_monitor([(area, 1.0)].into_iter(), size), None);
        size.position = None;
        assert_eq!(best_monitor([(area, 1.0)].into_iter(), size), None);

        assert_eq!(
            area.constrain(WindowPosition { x: 1850, y: -10 }, 1200.0, 800.0),
            WindowPosition { x: 720, y: 40 }
        );
        assert_eq!(
            area.constrain(WindowPosition { x: 1850, y: 1000 }, 1200.0, 800.0),
            WindowPosition { x: 720, y: 280 }
        );
    }
}
