import { createRoot } from 'react-dom/client';
import { PyInstallerPlugin } from './PyInstallerPlugin';
import './pyinstaller.css';
createRoot(document.getElementById('pyinstaller-root')!).render(<PyInstallerPlugin sdk={window.devtoolspace} />);
