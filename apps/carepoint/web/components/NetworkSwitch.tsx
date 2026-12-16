import { Building2, Globe } from 'lucide-react';

/**
 * The Records API finds the zone from the address of the browser. This switch
 * can only ask for the view from outside, never for the one of the hospital.
 */
export function NetworkSwitch({
  outside,
  zone,
  onChange,
}: {
  outside: boolean;
  zone?: string;
  onChange: (outside: boolean) => void;
}) {
  const Icon = zone === 'hospital' ? Building2 : Globe;
  return (
    <div className="cp-inline">
      <span className={`cp-pill ${zone === 'hospital' ? 'cp-pill-ok' : 'cp-pill-warn'}`}>
        <Icon size={12} aria-hidden="true" />
        Network: {zone ?? '…'}
      </span>
      <label className="cp-inline cp-small">
        <input
          type="checkbox"
          checked={outside}
          onChange={(event) => onChange(event.target.checked)}
        />
        View from outside the hospital
      </label>
    </div>
  );
}
