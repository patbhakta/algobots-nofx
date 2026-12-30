import { Component, type ReactNode, type ErrorInfo } from 'react'

interface Props {
  children: ReactNode
  label?: string
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ErrorBoundary${this.props.label ? ':' + this.props.label : ''}]`, error, info.componentStack)
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            margin: 24,
            padding: 20,
            border: '1px solid rgba(176, 58, 46, 0.4)',
            borderRadius: 10,
            background: '#F7F1E6',
            color: '#1A1813',
            fontFamily: 'inherit',
            maxWidth: 640,
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 8 }}>
            {this.props.label ? `${this.props.label} hit an error` : 'Something went wrong'}
          </div>
          <div style={{ fontSize: 12, fontFamily: 'ui-monospace, monospace', opacity: 0.75, marginBottom: 12, wordBreak: 'break-word' }}>
            {String(this.state.error.message)}
          </div>
          <button
            onClick={() => this.setState({ error: null })}
            style={{
              padding: '6px 14px',
              borderRadius: 8,
              border: '1px solid #1A1813',
              background: '#F1ECE2',
              color: '#1A1813',
              fontWeight: 600,
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            Try again
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
