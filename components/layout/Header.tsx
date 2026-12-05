import { formatTime } from '../../lib/format';
import type { AuthUser } from '../../types';

interface HeaderProps {
  secondsElapsed: number;
  recentPenalty?: number | null;
  /** Remounts the badge so back-to-back penalties replay its animation. */
  penaltyCount?: number;
  user?: AuthUser;
  onLogout: () => void;
}

export function Header({ secondsElapsed, recentPenalty, penaltyCount, user, onLogout }: HeaderProps) {
  return (
    <header className="header">
      <div className="brand">
        <span className="brand-icon">🧩</span>
        <div className="title-group">
          <h1>Bluesky Xword Prototype</h1>
          <p>5x5 Mini &bull; Branch: <code>aarons_prototype</code></p>
        </div>
      </div>

      <div className="timer-box">
        <span>⏱️</span>
        <span>{formatTime(secondsElapsed)}</span>
        {recentPenalty != null && (
          <span key={penaltyCount} className="penalty-badge" data-testid="penalty-badge">
            +{recentPenalty}s
          </span>
        )}
      </div>

      {user && (
        <div className="user-box">
          {user.avatar && <img className="user-avatar" src={user.avatar} alt="" />}
          <span className="user-handle">@{user.handle}</span>
          <button className="btn btn-secondary" onClick={onLogout}>
            Log out
          </button>
        </div>
      )}
    </header>
  );
}
