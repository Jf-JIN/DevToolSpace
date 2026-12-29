import {useEffect, useRef, useState} from 'react';
import {BrandIcon} from '../../components/BrandIcon';
import {Icon, type IconName} from '../../components/Icon';
import {Modal} from '../../components/Modal';
import {useFeedback} from '../../components/Feedback';
import {t, useLanguage} from '../../i18n';
import {rememberGuide} from './state';
import './onboarding.css';

const chapters: {title: string; heading: string; summary: string; icon: IconName; instructions: string[]}[] = [
  {title: 'Welcome', heading: 'Make repeated work a reusable workflow', icon: 'spark', summary: 'Start with one local command, then add deployment and development tools as you need them.', instructions: [
    'A project contains related workflows and a working root directory.',
    'A workflow organizes steps. Each step runs a command or transfers files.',
    'This guide only explains the interface. It does not create projects, change configuration or run commands.',
  ]},
  {title: 'Projects', heading: 'Create your first project', icon: 'projects', summary: 'Open Project overview, choose New project, and start with a blank project.', instructions: [
    'Give the project a name and choose its root directory. Relative working paths can refer to this root.',
    'Create a workflow for one repeatable job, such as building or deploying an application.',
    'Use groups, favorites and search to organize projects. Drag the handles to change their order.',
  ]},
  {title: 'Steps', heading: 'Begin with a simple local command', icon: 'code', summary: 'Add a Local command step and choose an interpreter available on your computer.', instructions: [
    'Use CMD or PowerShell on Windows, or Bash / Sh on Linux. Set the working directory when the command needs project files.',
    'Try the example command below, save your changes, then use the play button on that step.',
    'Groups control execution order: sequential, parallel with all completed, or parallel with any completed before continuing.',
  ]},
  {title: 'Servers', heading: 'Connect a server before deploying', icon: 'server', summary: 'Open Servers to configure SSH, then select targets for your project or workflow.', instructions: [
    'Enter the host, port and username, and choose password, private key or an already configured SSH Agent.',
    'Get the host fingerprint, verify it through a trusted source, and test the connection before using it.',
    'Remote commands and upload/download steps use the selected targets. Review both local and remote paths.',
  ]},
  {title: 'Variables', heading: 'Reuse paths and values between steps', icon: 'code', summary: 'Insert variables in commands and paths instead of repeating fixed values.', instructions: [
    'Variables and environments lists project values, environment sets and built-in random or time variables.',
    'Declare exported values on a step to reuse its configured fields, stdout or a regular-expression match later.',
    'Keep dependent steps in the correct order. A value exported by an unfinished step is not available yet.',
  ]},
  {title: 'Run', heading: 'Preview, run and follow the output', icon: 'play', summary: 'Check the run preview before starting real work.', instructions: [
    'Each independent run has its own tab, progress, output and input. The maximum concurrency setting applies across runs.',
    'You can cancel a workflow, a project or a whole run. Completed output remains available in Run history.',
    'Select terminal text to copy with Ctrl+C or the context menu. Ctrl+C without selected text does not interrupt a command.',
  ]},
  {title: 'Extensions', heading: 'Add tools when you need them', icon: 'plugin', summary: 'Install plugins from Extensions and review their requested permissions.', instructions: [
    'Load a plugin directory or import a ZIP / JSON package. Each enabled plugin gets its own button on the right tool rail.',
    'Open a tool beside your project or in a separate window. PyInstaller and Nuitka generate commands for you to review.',
    'The plugin development kit, examples and SDK guides can be exported from Extensions.',
  ]},
  {title: 'Ready', heading: 'You are ready for your first run', icon: 'check', summary: 'A small successful workflow is the best starting point.', instructions: [
    'Create a blank project, add one local command, save it and run that step.',
    'Add server targets, variables and more steps after the first command works.',
    'Open Settings → Getting started whenever you want to view this guide again.',
  ]},
];

function Preview({step}: {step: number}) {
  return <aside className="guide-preview" aria-label={t('Guide example')}>
    <div className="guide-preview-caption"><span>{t('Guide example')}</span><span>{t('Preview only')}</span></div>
    {step === 0 || step === 7 ? <div className="guide-concepts">
      {(['Projects', 'Flows', 'Steps'] as const).map((text, index) => <div key={text}>
        <Icon name={(['projects', 'sequence', 'code'] as const)[index]} size={23}/><strong>{t(text)}</strong>
        <span>{t(['Organize related work', 'Define one repeatable job', 'Run a command or transfer files'][index])}</span>
      </div>)}
    </div> : step === 1 ? <div className="guide-sample-project">
      <div><Icon name="star" size={15}/><Icon name="projects"/><strong>{t('Demo project')}</strong></div>
      <div className="guide-sample-flow"><Icon name="sequence" size={15}/>{t('Build and deploy')}</div>
      <div className="guide-sample-step"><span>1</span><Icon name="code" size={15}/>{t('Build application')}</div>
    </div> : step === 2 ? <>
      <div className="guide-mode-list">{['Sequential', 'Wait for all', 'Continue after any'].map(text => <span key={text}>{t(text)}</span>)}</div>
      <div className="guide-code-caption"><Icon name="code" size={15}/>{t('Your first command')}</div>
      <pre><code>echo Hello DevToolSpace</code></pre>
    </> : step === 3 ? <div className="guide-server-example">
      <Icon name="server" size={30}/><strong>deploy@example.invalid:22</strong>
      <span><Icon name="lock" size={14}/>{t('Verify the fingerprint before connecting')}</span>
    </div> : step === 4 ? <div className="guide-variable-list">
      <div><code>{'${project.root}'}</code><span>{t('Project root directory')}</span></div>
      <div><code>{'${sys.uuid}'}</code><span>UUID</span></div>
      <div><Icon name="code" size={15}/><span>{t('Step export')}</span><Icon name="chevron" size={14}/><span>{t('Later step')}</span></div>
    </div> : step === 5 ? <>
      <div className="guide-run-tabs"><span>{t('Run {0}', [1])}</span><span>{t('Run {0}', [2])}</span></div>
      <pre><code><span className="guide-log-time">[12:00:00]</span> Hello DevToolSpace<br/><span className="guide-log-time">[12:00:01]</span> {t('Step completed')}</code></pre>
    </> : <div className="guide-plugin-example">
      <div className="guide-plugin-panel"><Icon name="plugin" size={27}/><strong>PyInstaller / Nuitka</strong><span>{t('Generate a command, then review it')}</span></div>
      <div className="guide-plugin-rail"><Icon name="code"/><Icon name="plugin"/><Icon name="spark"/></div>
    </div>}
  </aside>;
}

export function GettingStarted({onClose, onProjects}: {onClose: () => void; onProjects: () => void}) {
  useLanguage();
  const {toast} = useFeedback();
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const finishing = useRef(false);
  const primary = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const chapter = chapters[index];
  const last = index === chapters.length - 1;

  useEffect(() => {
    const dialog = primary.current?.closest('dialog');
    if (!dialog) return;
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      const first = buttons[0], final = buttons[buttons.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        final?.focus();
      } else if (!event.shiftKey && (active === final || !dialog.contains(active))) {
        event.preventDefault();
        first?.focus();
      }
    };
    dialog.addEventListener('keydown', trap);
    return () => dialog.removeEventListener('keydown', trap);
  }, []);

  useEffect(() => {
    // Paging can remove the focused back/skip button; keep focus inside the dialog.
    const dialog = primary.current?.closest('dialog');
    if (index === 0 || (dialog && !dialog.contains(document.activeElement))) primary.current?.focus();
  }, [index]);

  async function dismiss(completed = false, projects = false) {
    if (finishing.current) return;
    finishing.current = true;
    setSaving(true);
    try {
      await rememberGuide(completed ? 'completed' : 'dismissed');
    } catch {
      toast(t('Guide progress could not be saved. The guide may appear again next time.'), true);
    }
    onClose();
    if (projects) {
      onProjects();
    } else {
      const target = returnFocus.current;
      requestAnimationFrame(() => {
        if (target?.isConnected && !document.querySelector('dialog[open]')) target.focus();
      });
    }
  }

  function move(delta: number) {
    setIndex(value => Math.max(0, Math.min(chapters.length - 1, value + delta)));
  }

  return <Modal title={t('Getting started')} className="onboarding-modal" wide onClose={() => void dismiss()}>
    <div className="guide-top">
      <BrandIcon/><div><strong>DevToolSpace</strong><span>{t('A quick tour of your development workspace')}</span></div>
      <span className="guide-counter" aria-live="polite">{t('Step {0} of {1}', [index + 1, chapters.length])}</span>
    </div>
    <div className="guide-progress" role="progressbar" aria-label={t('Guide progress')} aria-valuemin={1} aria-valuemax={chapters.length} aria-valuenow={index + 1}>
      <span style={{width: ((index + 1) / chapters.length * 100) + '%'}}/>
    </div>
    <div className="guide-layout modal-body">
      <nav className="guide-chapters" aria-label={t('Guide chapters')}>
        {chapters.map((item, position) => <button type="button" key={item.title} disabled={saving} aria-current={position === index ? 'step' : undefined} className={position === index ? 'current' : ''} onClick={() => setIndex(position)}>
          <span className="guide-chapter-number">{position < index ? <Icon name="check" size={13}/> : position + 1}</span><span>{t(item.title)}</span>
        </button>)}
      </nav>
      <section className="guide-content" aria-labelledby="guide-step-heading">
        <div className="guide-heading-icon"><Icon name={chapter.icon} size={25}/></div>
        <h3 id="guide-step-heading">{t(chapter.heading)}</h3>
        <p className="guide-summary">{t(chapter.summary)}</p>
        <Preview step={index}/>
        <ol className="guide-instructions">{chapter.instructions.map((text, position) => <li key={text}><span>{position + 1}</span><p>{t(text)}</p></li>)}</ol>
      </section>
    </div>
    <div className="modal-footer guide-footer">
      <button key="skip" className="text-button guide-skip" disabled={saving} onClick={() => void dismiss()}>{t('Skip guide')}</button>
      <span className="guide-footer-hint">{t('Available again in Settings')}</span>
      <button key="back" className="button" disabled={index === 0 || saving} onClick={() => move(-1)}>{t('Previous')}</button>
      {last && <button key="projects" className="button" disabled={saving} onClick={() => void dismiss(true, true)}>{t('Go to project overview')}</button>}
      <button key="primary" ref={primary} className="button primary" autoFocus disabled={saving} onClick={() => last ? void dismiss(true) : move(1)}>
        {saving ? t('Saving…') : last ? t('Start using DevToolSpace') : t('Next')}<Icon name="chevron" size={14}/>
      </button>
    </div>
  </Modal>;
}
