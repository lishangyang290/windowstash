import React from 'react';
import { Loading } from './Loading';
import ReactDOM from 'react-dom/client';
import { initializeDiagnostics } from './lib/diagnostics';
const Surface = React.lazy(() => location.hash === '#tray-menu' ? import('./TrayMenu') : location.hash === '#diagnostics' ? import('./Diagnostics') : import('./App'));
initializeDiagnostics();
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><React.Suspense fallback={<Loading compact={location.hash === '#tray-menu' || location.hash === '#diagnostics'} />}><Surface /></React.Suspense></React.StrictMode>);
