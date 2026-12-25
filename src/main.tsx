import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {vigiarInstalacao} from './lib/instalar';
import {observarTeclado} from './lib/janela';

vigiarInstalacao();
observarTeclado();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
