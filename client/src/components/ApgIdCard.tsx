import type { InternProfile } from '@apg/shared';
import logo from '../assets/logo-phoenix.png';
import { QrCode } from './QrCode.tsx';

/** "APG-2026-019" printed the way the office ID does: "APG - 2026 - 019". */
function idNumber(employeeId: string): string {
  return employeeId.trim().replace(/\s*-\s*/g, ' - ');
}

/**
 * The intern's APG company ID, drawn like the printed one: white card, black and gold corners, the tall
 * "ALPHA PREMIER", the photo, and the dark band with the name in gold, the role, the QR code and the employee number.
 * Until photos come over from the attendance system, a silhouette stands in for the photo.
 */
export function ApgIdCard({ profile, archived }: { profile: InternProfile; archived?: boolean }) {
  const name = [profile.firstName, profile.lastName, profile.suffix].map((part) => part.trim()).filter(Boolean).join(' ');
  const role = profile.department.trim() || 'Intern';
  // The band holds two lines of name and two of role, like the printed card: longer text gets a smaller size.
  const nameSize = name.length <= 18 ? '' : name.length <= 30 ? ' is-long' : ' is-longer';
  const roleSize = role.length <= 22 ? '' : role.length <= 40 ? ' is-long' : ' is-longer';
  return (
    <figure className={`apg-id${archived ? ' is-archived' : ''}`} aria-label={`APG ID of ${name}`}>
      <svg className="apg-id-art" viewBox="0 0 638 1004" preserveAspectRatio="none" aria-hidden>
        <defs>
          <linearGradient id="apgIdGold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f7e48a" />
            <stop offset=".45" stopColor="#cfa646" />
            <stop offset="1" stopColor="#8a6620" />
          </linearGradient>
          <pattern id="apgIdDots" width="13" height="13" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.5" fill="#bdbdbd" />
          </pattern>
          <radialGradient id="apgIdDotFade" cx=".6" cy=".3" r=".38">
            <stop offset="0" stopColor="#fff" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <mask id="apgIdDotMask">
            <rect width="638" height="1004" fill="url(#apgIdDotFade)" />
          </mask>
        </defs>
        <rect width="638" height="1004" fill="#fbfaf7" />
        <rect width="638" height="1004" fill="url(#apgIdDots)" mask="url(#apgIdDotMask)" opacity=".5" />
        {/* Top right: black corner with gold stripes */}
        <polygon points="300,0 638,0 638,372" fill="#161616" />
        <polygon points="420,0 478,0 638,176 638,240" fill="url(#apgIdGold)" />
        <polyline points="352,0 638,314" stroke="#d8b65a" strokeWidth="3" fill="none" />
        <polyline points="334,0 638,334" stroke="#d8b65a" strokeWidth="2" fill="none" />
        <polygon points="548,0 638,0 638,96" fill="#2c2c2c" />
        <polygon points="606,300 638,268 638,560 612,540" fill="url(#apgIdGold)" />
        {/* Bottom: the dark band with a gold edge, then the black strip */}
        <polygon points="334,694 638,694 638,958 76,958" fill="#262626" />
        <polyline points="58,966 330,686 638,686" stroke="url(#apgIdGold)" strokeWidth="5" fill="none" />
        <rect y="958" width="638" height="46" fill="#111" />
        <polyline points="44,1004 82,972 638,972" stroke="url(#apgIdGold)" strokeWidth="4" fill="none" />
      </svg>

      <div className="apg-id-logo">
        <img src={logo} alt="" />
        <span className="apg-id-company">Alpha Premier</span>
        <span className="apg-id-group">Group of Companies</span>
      </div>

      <div className="apg-id-vertical" aria-hidden>
        <span>Alpha</span>
        <span>Premier</span>
      </div>

      <div className="apg-id-photo" title="The photo will come from the attendance system">
        <svg viewBox="0 0 200 220" aria-hidden>
          <defs>
            <linearGradient id="apgIdPerson" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#d9d6ce" />
              <stop offset="1" stopColor="#b9b5ab" />
            </linearGradient>
          </defs>
          <circle cx="100" cy="72" r="44" fill="url(#apgIdPerson)" />
          <path d="M18 220c4-58 40-92 82-92s78 34 82 92z" fill="#2a2a2a" />
          <path d="M84 128l16 34 16-34z" fill="#f1efe9" />
        </svg>
      </div>

      <figcaption className="apg-id-band">
        <span className={`apg-id-name${nameSize}`} title={name}>
          {name}
        </span>
        <span className={`apg-id-role${roleSize}`} title={role}>
          {role}
        </span>
      </figcaption>

      {profile.employeeId.trim() ? (
        <>
          <div className="apg-id-qr">
            <QrCode text={profile.employeeId.trim()} label={`QR code for ${profile.employeeId.trim()}`} size={64} />
          </div>
          <span className="apg-id-number tabular">Employee no: {idNumber(profile.employeeId)}</span>
        </>
      ) : (
        <span className="apg-id-number is-missing">No employee ID yet</span>
      )}
      {archived ? <span className="apg-id-stamp">Archived</span> : null}
    </figure>
  );
}
