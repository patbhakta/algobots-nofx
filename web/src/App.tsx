import { ConfirmDialogProvider } from './components/common/ConfirmDialog'
import { AuthProvider } from './contexts/AuthContext'
import { LanguageProvider } from './contexts/LanguageContext'
import { AppRoutes } from './router/AppRoutes'
import { ErrorBoundary } from './components/common/ErrorBoundary'

export default function App() {
  return (
    <LanguageProvider>
      <AuthProvider>
        <ConfirmDialogProvider>
          <ErrorBoundary label="App">
            <AppRoutes />
          </ErrorBoundary>
        </ConfirmDialogProvider>
      </AuthProvider>
    </LanguageProvider>
  )
}
