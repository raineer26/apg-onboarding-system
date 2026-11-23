import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { applySavedTextSize } from './components/ui.tsx';
import { RouterProvider } from './router.tsx';
import { ToastProvider } from './toasts.tsx';
import './styles.css';

applySavedTextSize();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </RouterProvider>
  </StrictMode>,
);
