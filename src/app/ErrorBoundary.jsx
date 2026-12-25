import { Component } from 'react';
import { Button } from '../ui/primitives.jsx';
import Icon from '../ui/Icon.jsx';
import { isMissingChunk, reloadOnce } from '../lib/version.js';

/**
 * 画面の中で起きたエラーで、アプリ全体が真っ白にならないようにする（メニューは使えるまま）。
 * 新しい版の公開で古い分割ファイルが無くなっていた時は、自動で 1回だけ開き直す。
 * resetKey（今の画面）が変わったら、エラーの表示をやめる
 */
export default class ErrorBoundary extends Component {
  state = { error: null, reloading: false };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error('[page]', error);
    if (isMissingChunk(error) && reloadOnce()) this.setState({ reloading: true });
  }

  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null, reloading: false });
  }

  render() {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;
    if (reloading) return <p className="py-16 text-center text-sm text-muted">新しい版に切り替えています…</p>;
    const offline = isMissingChunk(error) && navigator.onLine === false;
    return (
      <div className="card card-pad flex flex-col items-center py-12 text-center" role="alert">
        <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-3 text-muted"><Icon name={offline ? 'wifi-off' : 'circle-alert'} size={22} /></span>
        <h1 className="text-[15px] font-bold text-ink">{offline ? '通信できないため、この画面を開けません' : 'この画面を表示できませんでした'}</h1>
        <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-muted">
          {offline ? '電波の良い所で、もう一度開いてください。' : '開き直すと直ることがあります。続く時は、開いた画面と時刻を管理者に伝えてください。'}
        </p>
        <Button variant="primary" icon="refresh-cw" className="mt-5" onClick={() => window.location.reload()}>開き直す</Button>
        {!offline ? <p className="mt-4 max-w-sm break-all text-[11px] text-muted">{String(error.message || error).slice(0, 160)}</p> : null}
      </div>
    );
  }
}
