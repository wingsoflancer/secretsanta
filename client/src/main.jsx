import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { CurrencyProvider } from './currency.jsx';
import { SessionProvider } from './session.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <SessionProvider>
      <CurrencyProvider>
        <App />
      </CurrencyProvider>
    </SessionProvider>
  </React.StrictMode>
);
