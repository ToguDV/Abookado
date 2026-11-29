import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/index.css'
import { ToastProvider } from '../src/components/ToastProvider'
import { ThemeProvider } from '../src/lib/theme'
import { App } from './App'
import { SessionProvider } from './lib/session'

const container = document.getElementById('root')
if (!container) throw new Error('app/index.html is missing #root')

createRoot(container).render(
  <StrictMode>
    <ThemeProvider>
      <SessionProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </SessionProvider>
    </ThemeProvider>
  </StrictMode>,
)
