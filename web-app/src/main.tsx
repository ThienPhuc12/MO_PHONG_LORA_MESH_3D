import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './components/App'
import './index.css'
import './components/comparison/comparison.css'

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
