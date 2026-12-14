import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app.css'
import { App } from '../src/entrypoints/options/App'

// The same page as the extension's options page (src/entrypoints/options/main.tsx), served at /app/.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
