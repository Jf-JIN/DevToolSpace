import {createRoot} from 'react-dom/client';
import {CryptoTools} from './CryptoTools';
import '../../../plugin-tools/ui/select.css';
import './crypto-tools.css';
createRoot(document.getElementById('crypto-tools-root')!).render(<CryptoTools sdk={window.devtoolspace}/>);
