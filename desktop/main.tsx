import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/index.css'
import { ThemeProvider, bootstrapTheme } from '../src/lib/theme'
import { ConnectScreen } from './ConnectScreen'

const container = document.getElementById('root')
if (!container) throw new Error('index.html is missing #root')

/* the window paints before React mounts: the class has to be on <html> first */
bootstrapTheme()

createRoot(container).render(
  <StrictMode>
    <ThemeProvider>
      <ConnectScreen />
    </ThemeProvider>
  </StrictMode>,
)
