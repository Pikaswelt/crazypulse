import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/app.css';
import { applyTvModeClass } from './platform/tvMode';
import { applyPerfModeClass } from './platform/perfMode';

applyTvModeClass();
applyPerfModeClass();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
