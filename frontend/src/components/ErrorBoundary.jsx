import { Component } from 'react'
import i18n from '../i18n'

/** Last-resort screen: if any page crashes while rendering, show a way out instead of a blank page. */
export default class ErrorBoundary extends Component {
  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('UI crashed:', error, info?.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="min-h-[60vh] grid place-items-center p-6">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-xl font-bold text-stone-900">{i18n.t('common.crashTitle')}</h1>
          <p className="text-stone-600">{i18n.t('common.crashBody')}</p>
          <button onClick={() => window.location.reload()}
            className="rounded-xl bg-green-800 text-white font-semibold px-5 py-2.5 hover:bg-green-900">
            {i18n.t('common.reload')}
          </button>
        </div>
      </div>
    )
  }
}
