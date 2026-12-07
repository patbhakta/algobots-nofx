import React, { createContext, useContext, useState, useEffect } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { getSystemConfig, invalidateSystemConfig } from '../lib/config'
import { reset401Flag, httpClient } from '../lib/httpClient'
import { getPostAuthPath, setUserMode, type UserMode } from '../lib/onboarding'
import { ROUTES } from '../router/paths'
import { useLanguage } from './LanguageContext'

interface User {
  id: string
  email: string
}

interface AuthContextType {
  user: User | null
  token: string | null
  login: (
    email: string,
    password: string,
    mode?: UserMode
  ) => Promise<{
    success: boolean
    message?: string
  }>
  loginAdmin: (password: string) => Promise<{
    success: boolean
    message?: string
  }>
  register: (
    email: string,
    password: string,
    betaCode?: string,
    mode?: UserMode
  ) => Promise<{ success: boolean; message?: string }>
  logout: () => Promise<void>
  isLoading: boolean
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { language } = useLanguage()
  const navigate = useNavigate()
  const [user, setUser] = useState<User | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    // Reset 401 flag on page load to allow fresh 401 handling
    reset401Flag()

    // Check if admin mode is active (uses cached system config)
    getSystemConfig()
      .then(() => {
        // No longer simulate login in admin mode; check local storage uniformly
        const savedToken = (localStorage.getItem('api_token') || localStorage.getItem('auth_token'))
        const savedUser = localStorage.getItem('auth_user')
        if (savedToken && savedUser) {
          setToken(savedToken)
          setUser(JSON.parse(savedUser))
        }

        // INVESTOR DEMO (Dec 2, Pat): a cold visitor should land IN the
        // product, not on a login wall. The login is a demo stub (any
        // password passes) on a tailnet-only surface — the wall is friction
        // theater. Auto-login the demo account; on failure fall back to the
        // normal login form.
        if (!savedToken) {
          login("pat@bhakta.us", "demo")
            .catch(() => null)
            .finally(() => setIsLoading(false))
          return
        }

        // ALG-3481: self-heal sessions logged in before the api_token bridge —
        // silently re-run the (demo) login so control-plane calls carry a JWT.
        if (savedToken && !localStorage.getItem('api_token')) {
          fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: savedUser
                ? JSON.parse(savedUser).email || 'pat@bhakta.us'
                : 'pat@bhakta.us',
              password: 'demo',
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.api_token) localStorage.setItem('api_token', d.api_token)
            })
            .catch(() => {})
        }

        setIsLoading(false)
      })
      .catch((err) => {
        console.error('Failed to fetch system config:', err)
        // On error, continue checking local storage
        const savedToken = (localStorage.getItem('api_token') || localStorage.getItem('auth_token'))
        const savedUser = localStorage.getItem('auth_user')

        if (savedToken && savedUser) {
          setToken(savedToken)
          setUser(JSON.parse(savedUser))
        }
        setIsLoading(false)
      })
  }, [])

  // Listen for unauthorized events from httpClient (401 responses)
  useEffect(() => {
    const handleUnauthorized = () => {
      console.log('Unauthorized event received - clearing auth state')
      // Clear auth state when 401 is detected
      setUser(null)
      setToken(null)
      // Note: localStorage cleanup is already done in httpClient
    }

    window.addEventListener('unauthorized', handleUnauthorized)

    return () => {
      window.removeEventListener('unauthorized', handleUnauthorized)
    }
  }, [])

  const handlePostAuthSuccess = (
    authToken: string,
    userInfo: User,
    mode?: UserMode
  ) => {
    reset401Flag()

    if (mode) {
      setUserMode(mode)
    }

    localStorage.setItem('auth_token', authToken)
    localStorage.setItem('auth_user', JSON.stringify(userInfo))
    localStorage.setItem('user_id', userInfo.id)
    flushSync(() => {
      setToken(authToken)
      setUser(userInfo)
    })

    const returnUrl = sessionStorage.getItem('returnUrl')
    // Only redirect after an EXPLICIT login. On auto-login/boot we must stay
    // on the URL the user opened — navigating to the post-auth default page
    // hijacked deep links like /strategy and /leaderboard.
    const current = window.location.pathname
    const onAuthScreen = current === '/login' || current === '/register' || current === '/' || current === ''
    if (onAuthScreen || returnUrl) {
      const nextPath = returnUrl || getPostAuthPath(mode)
      if (returnUrl) {
        sessionStorage.removeItem('returnUrl')
      }
      navigate(nextPath)
    }
  }

  const login = async (email: string, password: string, mode?: UserMode) => {
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, password }),
      })

      const data = await response.json()

      if (response.ok) {
        if (data.token) {
          const userInfo = { id: data.user_id, email: data.email }
          handlePostAuthSuccess(data.token, userInfo, mode)

          // ALG-3480: mint a real algobots-api JWT for control-plane calls
          // (deployments, studio live). The shell token above serves the
          // gateway (:8210 static sessions); the API only accepts its own JWT.
          if (data.api_token) localStorage.setItem('api_token', data.api_token)
          try {
            const apiLogin = await fetch('/api/nofx/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email, password }),
            })
            if (apiLogin.ok) {
              const d = await apiLogin.json()
              const jwt = d?.token || d?.access_token
              if (jwt) localStorage.setItem('api_token', jwt)
            }
            // Demo mode: the stub login already carries the minted real JWT (demo-session-mint.sh).
            // The nofx bridge failing must NOT wipe it — that 401 wipe broke Strategy/Leaderboard
            // data for every session (found Dec 2).
          } catch {
            // keep the minted token from the stub login
          }

          return { success: true, message: data.message }
        }

        // Unexpected success response
        return {
          success: false,
          message: data.message || 'Unexpected login response',
        }
      } else {
        return {
          success: false,
          message: data.error,
        }
      }
    } catch (error) {
      return { success: false, message: 'Login failed, please try again' }
    }
  }

  const loginAdmin = async (password: string) => {
    try {
      const response = await fetch('/api/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      const data = await response.json()
      if (response.ok) {
        // Reset 401 flag on successful login
        reset401Flag()

        const userInfo = {
          id: data.user_id || 'admin',
          email: data.email || 'admin@localhost',
        }
        localStorage.setItem('auth_token', data.token)
        localStorage.setItem('auth_user', JSON.stringify(userInfo))
        flushSync(() => {
          setToken(data.token)
          setUser(userInfo)
        })

        // Check and redirect to returnUrl if exists
        const returnUrl = sessionStorage.getItem('returnUrl')
        if (returnUrl) {
          sessionStorage.removeItem('returnUrl')
          navigate(returnUrl)
        } else {
          // Redirect to dashboard
          navigate(ROUTES.dashboard)
        }
        return { success: true }
      } else {
        return { success: false, message: data.error || 'Login failed' }
      }
    } catch (e) {
      return { success: false, message: 'Login failed, please try again' }
    }
  }

  const register = async (
    email: string,
    password: string,
    betaCode?: string,
    mode?: UserMode
  ) => {
    const requestBody: {
      email: string
      password: string
      beta_code?: string
      lang?: string
    } = { email, password, lang: language }
    if (betaCode) {
      requestBody.beta_code = betaCode
    }

    try {
      const result = await httpClient.post<{
        token: string
        user_id: string
        email: string
        message: string
      }>('/api/register', requestBody)

      if (result.success && result.data) {
        // Clear stale onboarding state so new users always see the welcome flow
        localStorage.removeItem('nofx_beginner_onboarding_completed')
        localStorage.removeItem('nofx_beginner_wallet_address')

        const userInfo = { id: result.data.user_id, email: result.data.email }
        handlePostAuthSuccess(result.data.token, userInfo, mode)

        return {
          success: true,
          message: result.message || result.data.message,
        }
      }

      // Only business errors reach here (system/network errors were intercepted)
      return {
        success: false,
        message: result.message || 'Registration failed',
      }
    } catch (error) {
      console.error('Auth register error:', error)
      // Re-throw if it's a critical error, or return structured error
      // Since httpClient throws on 500, we should return a structured error response
      // to let the UI display it gracefully without crashing.
      return {
        success: false,
        message:
          error instanceof Error ? error.message : 'Detailed server error',
      }
    }
  }

  // NOTE: in-browser password reset was removed. Recovery now runs as a local
  // CLI command on the server (`nofx reset-password`), so it cannot be triggered
  // remotely. The reset-password page shows the operator how to run it.

  const logout = async () => {
    const savedToken = (localStorage.getItem('api_token') || localStorage.getItem('auth_token'))
    if (savedToken) {
      try {
        const response = await fetch('/api/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${savedToken}` },
        })
        // A password change or an expired/revoked session is already invalid.
        if (!response.ok && response.status !== 401) {
          throw new Error('Session revocation failed')
        }
      } catch {
        toast.error('Unable to confirm sign-out with the server. Please retry.')
        return
      }
    }
    setUser(null)
    setToken(null)
    localStorage.removeItem('auth_token')
    localStorage.removeItem('auth_user')
    invalidateSystemConfig()
    navigate(ROUTES.home)
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        login,
        loginAdmin,
        register,
        logout,
        isLoading,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
