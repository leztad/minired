import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installApiAuthFetchInterceptor } from './utils/apiAuthInterceptor';

// Install global fetch interceptor (Tauri proxy + automatic Bearer token + 401 expiry signal)
installApiAuthFetchInterceptor();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
