import { Component } from 'react'

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('[Suki ErrorBoundary]', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children

    const { label = 'este módulo' } = this.props
    return (
      <div className="card" style={{ maxWidth: 520, margin: '48px auto' }}>
        <div className="card-body">
          <div className="empty-state">
            <div className="empty-state-icon">⚠️</div>
            <div className="empty-state-title">Algo salió mal en {label}</div>
            <div className="empty-state-text" style={{ fontFamily: 'var(--font-mono)', fontSize: 12, wordBreak: 'break-all' }}>
              {this.state.error.message}
            </div>
            <button
              className="btn-sm primary"
              style={{ marginTop: 16 }}
              onClick={() => this.setState({ error: null })}
            >
              Reintentar
            </button>
          </div>
        </div>
      </div>
    )
  }
}
