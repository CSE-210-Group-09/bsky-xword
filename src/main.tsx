import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { redirectToLoopbackIp } from '../lib/atproto/oauth';
import { MOCK_AUTH } from '../hooks/useAuth';

// Loopback OAuth in development only works from 127.0.0.1 (ADR 0011).
const reloading = import.meta.env.DEV && !MOCK_AUTH && redirectToLoopbackIp();

if (!reloading) ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
