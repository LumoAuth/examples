import * as React from 'react';

import { DeviceCode, fromDeviceAuthorization, type DeviceCodeStatus } from '@/components/device-code';

// The answer of `POST /oauth/device_authorization`, as the server sends it.
const response = {
  device_code: 'GmRhmhcxhwAzkoEqiMEg_DnyEysNkuNhszIySk9eS',
  user_code: 'WDJB-MJHT',
  verification_uri: 'https://app.lumoauth.dev/orgs/acme-corp/api/v1/oauth/device',
  verification_uri_complete: 'https://app.lumoauth.dev/orgs/acme-corp/api/v1/oauth/device?user_code=WDJB-MJHT',
  expires_in: 600,
  interval: 5,
};

// A stand-in for a QR code. Use the QR library of your project here.
function QrPlaceholder() {
  const cells = Array.from({ length: 81 }, (_, i) => (i * 7 + ((i * i) % 5)) % 3 === 0);
  return (
    <div className="grid size-24 grid-cols-9 gap-px" role="img" aria-label="QR code of the address">
      {cells.map((on, i) => (
        <span key={i} className={on ? 'bg-black' : 'bg-white'} />
      ))}
    </div>
  );
}

export default function Demo() {
  const [status, setStatus] = React.useState<DeviceCodeStatus>('waiting');
  const [code, setCode] = React.useState(() => fromDeviceAuthorization(response));
  // The preview "approves" by itself after a few seconds.
  React.useEffect(() => {
    if (status !== 'waiting') return;
    const timer = setTimeout(() => setStatus('connected'), 8000);
    return () => clearTimeout(timer);
  }, [status]);
  return (
    <DeviceCode
      code={code}
      status={status}
      deviceName="the Kinocast TV"
      qr={<QrPlaceholder />}
      onRestart={() => { setCode(fromDeviceAuthorization(response)); setStatus('waiting'); }}
    />
  );
}

export function States() {
  const code = { userCode: 'WDJB-MJHT', verificationUri: 'https://app.lumoauth.dev/orgs/acme-corp/api/v1/oauth/device' };
  return (
    <div className="grid w-full grid-cols-1 max-w-3xl items-start gap-4 md:grid-cols-2">
      <DeviceCode code={code} status="slow_down" deviceName="the forge CLI" />
      <DeviceCode code={code} status="connected" deviceName="the forge CLI" />
      <DeviceCode code={code} status="denied" deviceName="the forge CLI" onRestart={() => {}} />
      <DeviceCode code={code} status="expired" deviceName="the forge CLI" onRestart={() => {}} />
    </div>
  );
}
