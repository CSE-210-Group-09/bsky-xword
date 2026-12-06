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
      <div className="header-left">
        <div className="brand">
          <h1 className="brand-title">BLUESKY XWORD</h1>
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
      </div>

      {user && (
        <div className="user-box">
          {user.avatar && <img className="user-avatar" src={user.avatar} alt="" />}
          <span className="user-handle">@{user.handle}</span>
          <button className="btn btn-logout" onClick={onLogout}>
            Log out
          </button>
        </div>
      )}
    </header>
  );
}
