import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/index.css'
import { ToastProvider } from '../src/components/ToastProvider'
import { ThemeProvider } from '../src/lib/theme'
import { App } from './App'
import { OfflineProvider } from './lib/offline'
import { registerServiceWorker } from './lib/offlineStore'
import { SessionProvider } from './lib/session'

const container = document.getElementById('root')
if (!container) throw new Error('index.html is missing #root')

/* the shell is installable and boots offline; book bytes are explicit per book */
registerServiceWorker()

createRoot(container).render(
  <StrictMode>
    <ThemeProvider>
      <SessionProvider>
        <ToastProvider>
          <OfflineProvider>
            <App />
          </OfflineProvider>
        </ToastProvider>
      </SessionProvider>
    </ThemeProvider>
  </StrictMode>,
)
