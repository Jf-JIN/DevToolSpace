import type { ReactNode } from 'react';
import { FeedbackProvider } from '../components/Feedback';
import { WorkspaceProvider } from '../stores/WorkspaceStore';
import { SimulationPanel } from '../features/simulator/SimulationPanel';
import { previewMode } from '../api/client';
export function AppProviders({ children }: { children: ReactNode }) { return <FeedbackProvider><WorkspaceProvider>{children}{previewMode && <SimulationPanel />}</WorkspaceProvider></FeedbackProvider>; }
