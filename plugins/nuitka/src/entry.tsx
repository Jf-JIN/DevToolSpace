import { createRoot } from 'react-dom/client';
import { NuitkaPlugin } from './NuitkaPlugin';
import './nuitka.css';
createRoot(document.getElementById('nuitka-root')!).render(<NuitkaPlugin sdk={window.devtoolspace} />);
