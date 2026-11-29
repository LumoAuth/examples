// SAML 2.0 Service Provider helpers for Northgrid ERP.
//
// Supports:
//   - Parsing LumoAuth IdP Metadata XML (`/orgs/<org>/saml/idp/metadata`)
//   - Generating SP Metadata XML (`/saml/metadata`) with an RSA-2048 X.509 cert
//   - SP-initiated signed AuthnRequests (HTTP-Redirect RSA-SHA256)
//   - Verifying signed SAML 2.0 Responses & Assertions (both SP-initiated and
//     IdP-initiated unsolicited assertions) against IdP metadata certificates
//   - SP-initiated SAML Single Logout (signed LogoutRequest + verified LogoutResponse)
//   - Incoming IdP LogoutRequest verification and LogoutResponse generation

import { execFileSync } from 'node:child_process';
import { createHash, createSign, createVerify, randomBytes, X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { DOMParser } from '@xmldom/xmldom';
import { SignedXml } from 'xml-crypto';

export const NS_SAMLP = 'urn:oasis:names:tc:SAML:2.0:protocol';
export const NS_SAML = 'urn:oasis:names:tc:SAML:2.0:assertion';
export const NS_MD = 'urn:oasis:names:tc:SAML:2.0:metadata';
export const NS_DS = 'http://www.w3.org/2000/09/xmldsig#';

export const SIG_ALG_RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
export const DIGEST_ALG_SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';

const ALLOWED_SIGNATURE_ALGORITHMS = new Set([
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha384',
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512',
]);

const ALLOWED_DIGEST_ALGORITHMS = new Set([
  'http://www.w3.org/2001/04/xmlenc#sha256',
  'http://www.w3.org/2001/04/xmldsig-more#sha384',
  'http://www.w3.org/2001/04/xmlenc#sha512',
]);

const REDIRECT_NODE_ALGS = {
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256': 'RSA-SHA256',
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha384': 'RSA-SHA384',
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512': 'RSA-SHA512',
};

const FRIENDLY_ATTR_NAMES = {
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress': 'Email (WS-Fed)',
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name': 'Display name (WS-Fed)',
  'urn:oid:0.9.2342.19200300.100.1.3': 'Email (LDAP mail)',
  'urn:oid:2.16.840.1.113730.3.1.241': 'Display name (LDAP displayName)',
  'urn:oid:2.5.4.42': 'Given name (LDAP givenName)',
  'urn:oid:2.5.4.4': 'Family name (LDAP sn)',
};

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function pemToCleanBase64(pem) {
  return pem
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/\s+/g, '');
}

export function base64ToCertPem(b64) {
  const clean = b64.replace(/\s+/g, '');
  const lines = clean.match(/.{1,64}/g) ?? [clean];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

export function certInfo(pem) {
  const x509 = new X509Certificate(pem);
  const der = x509.raw;
  const sha256 = createHash('sha256').update(der).digest('hex').match(/.{2}/g).join(':').toUpperCase();
  return {
    pem,
    sha256,
    subject: x509.subject,
    validFrom: x509.validFrom,
    validTo: x509.validTo,
    serialNumber: x509.serialNumber,
  };
}

/**
 * Loads or generates an RSA-2048 X.509 certificate and private key for the ERP SP.
 * LumoAuth requires an RSA key of at least 2048 bits with a non-zero serial number
 * for signed AuthnRequests and SAML Single Logout.
 */
export function ensureSpKeyPair(certDir, cn = 'northgrid-erp.example.com') {
  fs.mkdirSync(certDir, { recursive: true });
  const keyPath = path.join(certDir, 'sp.key');
  const certPath = path.join(certDir, 'sp.crt');

  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    const serialHex = `0x${randomBytes(8).toString('hex')}`;
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-sha256',
        '-days',
        '1095',
        '-set_serial',
        serialHex,
        '-subj',
        `/CN=${cn}/O=Northgrid`,
        '-keyout',
        keyPath,
        '-out',
        certPath,
      ],
      { stdio: 'pipe' },
    );
    try {
      fs.chmodSync(keyPath, 0o600);
    } catch {
      // Ignore chmod errors on non-POSIX filesystems.
    }
  }

  const privateKeyPem = fs.readFileSync(keyPath, 'utf8');
  const certPem = fs.readFileSync(certPath, 'utf8');
  return {
    privateKeyPem,
    certPem,
    cert: certInfo(certPem),
  };
}

/**
 * Parses an XML string safely, rejecting DTD/ENTITY declarations to block XXE.
 */
export function parseXmlStrict(xml) {
  if (typeof xml !== 'string' || xml.trim() === '') {
    throw new Error('Empty SAML XML document.');
  }
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw new Error('Rejected SAML XML containing DTD or ENTITY declaration.');
  }
  const errors = [];
  const doc = new DOMParser({
    onError: (level, msg) => {
      if (level === 'error' || level === 'fatalError') errors.push(msg);
    },
  }).parseFromString(xml, 'text/xml');
  if (errors.length > 0 || !doc?.documentElement) {
    throw new Error(`Malformed SAML XML: ${errors.join('; ') || 'missing document element'}`);
  }
  return doc;
}

function elementsByLocalName(root, localName) {
  const out = [];
  const visit = (node) => {
    if (!node) return;
    if (node.nodeType === 1 && node.localName === localName) out.push(node);
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child);
  };
  visit(root);
  return out;
}

function directChildrenByLocalName(parent, localName) {
  const out = [];
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1 && child.localName === localName) out.push(child);
  }
  return out;
}

/**
 * Parses LumoAuth's public IdP metadata XML (`/orgs/<org>/saml/idp/metadata`).
 */
export function parseIdpMetadataXml(xml) {
  const doc = parseXmlStrict(xml);
  const root = doc.documentElement;
  const entityId = root.getAttribute('entityID') || '';
  if (!entityId) throw new Error('IdP metadata is missing EntityDescriptor/@entityID.');

  const idpDescriptor = elementsByLocalName(root, 'IDPSSODescriptor')[0];
  if (!idpDescriptor) throw new Error('IdP metadata is missing IDPSSODescriptor.');

  const ssoNodes = elementsByLocalName(idpDescriptor, 'SingleSignOnService');
  const ssoRedirect = ssoNodes.find((n) => (n.getAttribute('Binding') || '').includes('HTTP-Redirect'));
  const ssoPost = ssoNodes.find((n) => (n.getAttribute('Binding') || '').includes('HTTP-POST'));

  const sloNodes = elementsByLocalName(idpDescriptor, 'SingleLogoutService');
  const sloRedirect = sloNodes.find((n) => (n.getAttribute('Binding') || '').includes('HTTP-Redirect'));
  const sloPost = sloNodes.find((n) => (n.getAttribute('Binding') || '').includes('HTTP-POST'));

  const certificates = [];
  const seen = new Set();
  for (const keyDesc of elementsByLocalName(idpDescriptor, 'KeyDescriptor')) {
    const use = keyDesc.getAttribute('use');
    if (use && use !== 'signing') continue;
    for (const certNode of elementsByLocalName(keyDesc, 'X509Certificate')) {
      const clean = (certNode.textContent || '').replace(/\s+/g, '');
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      certificates.push(certInfo(base64ToCertPem(clean)));
    }
  }

  if (certificates.length === 0) {
    throw new Error('IdP metadata contains no signing X509Certificate.');
  }

  return {
    entityId,
    wantAuthnRequestsSigned: idpDescriptor.getAttribute('WantAuthnRequestsSigned') === 'true',
    ssoRedirectUrl: ssoRedirect?.getAttribute('Location') || ssoNodes[0]?.getAttribute('Location') || '',
    ssoPostUrl: ssoPost?.getAttribute('Location') || ssoNodes[0]?.getAttribute('Location') || '',
    sloRedirectUrl: sloRedirect?.getAttribute('Location') || sloNodes[0]?.getAttribute('Location') || '',
    sloPostUrl: sloPost?.getAttribute('Location') || sloNodes[0]?.getAttribute('Location') || '',
    certificates,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Generates standard SAML 2.0 Service Provider Metadata XML for Northgrid ERP.
 */
export function buildSpMetadataXml({ entityId, acsUrl, sloUrl, certPem }) {
  const cleanCert = pemToCleanBase64(certPem);
  return `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="${NS_MD}" xmlns:ds="${NS_DS}" entityID="${escapeXml(entityId)}">
  <md:SPSSODescriptor AuthnRequestsSigned="true" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:KeyDescriptor use="signing">
      <ds:KeyInfo>
        <ds:X509Data>
          <ds:X509Certificate>${cleanCert}</ds:X509Certificate>
        </ds:X509Data>
      </ds:KeyInfo>
    </md:KeyDescriptor>
    <md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${escapeXml(sloUrl)}"/>
    <md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${escapeXml(sloUrl)}"/>
    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>
    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${escapeXml(acsUrl)}" index="0" isDefault="true"/>
  </md:SPSSODescriptor>
</md:EntityDescriptor>
`;
}

/**
 * Encodes and signs an HTTP-Redirect SAML message query string per SAML Bindings §3.4.4.1.
 * Matches LumoAuth's RedirectBindingSignature::verify().
 */
export function buildSignedRedirectUrl({ destination, paramName, xml, relayState, privateKeyPem }) {
  const deflated = deflateRawSync(Buffer.from(xml, 'utf8'));
  const encodedMessage = deflated.toString('base64');

  const queryParts = [`${paramName}=${encodeURIComponent(encodedMessage)}`];
  if (relayState) {
    queryParts.push(`RelayState=${encodeURIComponent(relayState)}`);
  }
  queryParts.push(`SigAlg=${encodeURIComponent(SIG_ALG_RSA_SHA256)}`);

  const signedPayload = queryParts.join('&');
  const signer = createSign('RSA-SHA256');
  signer.update(signedPayload, 'utf8');
  const signature = signer.sign(privateKeyPem, 'base64');

  const separator = destination.includes('?') ? '&' : '?';
  return `${destination}${separator}${signedPayload}&Signature=${encodeURIComponent(signature)}`;
}

/**
 * Builds a signed SP-initiated SAML 2.0 AuthnRequest redirect URL.
 */
export function buildSignedAuthnRequestUrl({
  idpSsoUrl,
  spEntityId,
  acsUrl,
  relayState = '/',
  forceAuthn = false,
  privateKeyPem,
}) {
  const requestId = `_${randomBytes(16).toString('hex')}`;
  const issueInstant = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const forceAttr = forceAuthn ? ' ForceAuthn="true"' : '';

  const xml =
    `<samlp:AuthnRequest xmlns:samlp="${NS_SAMLP}" xmlns:saml="${NS_SAML}"` +
    ` ID="${requestId}" Version="2.0" IssueInstant="${issueInstant}"` +
    ` Destination="${escapeXml(idpSsoUrl)}"` +
    ` ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"` +
    ` AssertionConsumerServiceURL="${escapeXml(acsUrl)}"${forceAttr}>` +
    `<saml:Issuer>${escapeXml(spEntityId)}</saml:Issuer>` +
    `<samlp:NameIDPolicy Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress" AllowCreate="true"/>` +
    `</samlp:AuthnRequest>`;

  const redirectUrl = buildSignedRedirectUrl({
    destination: idpSsoUrl,
    paramName: 'SAMLRequest',
    xml,
    relayState,
    privateKeyPem,
  });

  return { requestId, issueInstant, xml, redirectUrl };
}

/**
 * Builds a signed SAML 2.0 LogoutRequest redirect URL targeting LumoAuth `/saml/idp/slo`.
 */
export function buildSignedLogoutRequestUrl({
  idpSloUrl,
  spEntityId,
  nameId,
  nameIdFormat = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  sessionIndex,
  relayState = '/?slo=complete',
  privateKeyPem,
}) {
  const requestId = `_${randomBytes(16).toString('hex')}`;
  const now = new Date();
  const issueInstant = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const notOnOrAfter = new Date(now.getTime() + 5 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const sessionIndexXml = sessionIndex ? `<samlp:SessionIndex>${escapeXml(sessionIndex)}</samlp:SessionIndex>` : '';

  const xml =
    `<samlp:LogoutRequest xmlns:samlp="${NS_SAMLP}" xmlns:saml="${NS_SAML}"` +
    ` ID="${requestId}" Version="2.0" IssueInstant="${issueInstant}"` +
    ` NotOnOrAfter="${notOnOrAfter}" Destination="${escapeXml(idpSloUrl)}">` +
    `<saml:Issuer>${escapeXml(spEntityId)}</saml:Issuer>` +
    `<saml:NameID Format="${escapeXml(nameIdFormat)}">${escapeXml(nameId)}</saml:NameID>` +
    sessionIndexXml +
    `</samlp:LogoutRequest>`;

  const redirectUrl = buildSignedRedirectUrl({
    destination: idpSloUrl,
    paramName: 'SAMLRequest',
    xml,
    relayState,
    privateKeyPem,
  });

  return { requestId, issueInstant, xml, redirectUrl };
}

/**
 * Builds a signed SAML 2.0 LogoutResponse redirect URL (used when an IdP sends a LogoutRequest).
 */
export function buildSignedLogoutResponseUrl({
  idpSloUrl,
  spEntityId,
  inResponseTo,
  relayState,
  privateKeyPem,
}) {
  const responseId = `_${randomBytes(16).toString('hex')}`;
  const issueInstant = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const xml =
    `<samlp:LogoutResponse xmlns:samlp="${NS_SAMLP}" xmlns:saml="${NS_SAML}"` +
    ` ID="${responseId}" InResponseTo="${escapeXml(inResponseTo)}" Version="2.0"` +
    ` IssueInstant="${issueInstant}" Destination="${escapeXml(idpSloUrl)}">` +
    `<saml:Issuer>${escapeXml(spEntityId)}</saml:Issuer>` +
    `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
    `</samlp:LogoutResponse>`;

  return buildSignedRedirectUrl({
    destination: idpSloUrl,
    paramName: 'SAMLResponse',
    xml,
    relayState,
    privateKeyPem,
  });
}

function assertAllowedXmlAlgorithms(signatureNode) {
  const sigMethod = elementsByLocalName(signatureNode, 'SignatureMethod')[0]?.getAttribute('Algorithm') || '';
  if (!ALLOWED_SIGNATURE_ALGORITHMS.has(sigMethod)) {
    throw new Error(`Disallowed or missing XML SignatureMethod "${sigMethod || 'none'}".`);
  }
  const digestMethods = elementsByLocalName(signatureNode, 'DigestMethod');
  if (digestMethods.length === 0) {
    throw new Error('XML Signature is missing DigestMethod.');
  }
  for (const dm of digestMethods) {
    const alg = dm.getAttribute('Algorithm') || '';
    if (!ALLOWED_DIGEST_ALGORITHMS.has(alg)) {
      throw new Error(`Disallowed XML DigestMethod "${alg || 'none'}".`);
    }
  }
  return sigMethod;
}

/**
 * Verifies a direct-child enveloped `<ds:Signature>` on `targetElement` against
 * any certificate published in LumoAuth's IdP metadata XML.
 */
function verifyElementSignature(xml, targetElement, certificates) {
  const sigNode = directChildrenByLocalName(targetElement, 'Signature')[0];
  if (!sigNode) return null;

  const sigAlgorithm = assertAllowedXmlAlgorithms(sigNode);
  const expectedRefId = targetElement.getAttribute('ID');
  const refUri = elementsByLocalName(sigNode, 'Reference')[0]?.getAttribute('URI') || '';
  if (!expectedRefId || refUri !== `#${expectedRefId}`) {
    throw new Error(`Signature reference "${refUri}" does not bind element ID "#${expectedRefId}".`);
  }

  for (const cert of certificates) {
    const verifier = new SignedXml({ publicCert: cert.pem });
    verifier.loadSignature(sigNode);
    if (verifier.checkSignature(xml)) {
      return {
        verified: true,
        algorithm: sigAlgorithm,
        certificateSha256: cert.sha256,
        certificateValidTo: cert.validTo,
      };
    }
  }
  throw new Error(`XML signature on <${targetElement.localName}> failed verification against IdP metadata certificates.`);
}

/**
 * Verifies a SAML 2.0 HTTP-POST Response against LumoAuth's IdP metadata XML.
 * Accepts both SP-initiated responses (matching a stored AuthnRequest ID) and
 * IdP-initiated unsolicited assertions (when InResponseTo is absent).
 */
export function verifySamlResponse({
  samlResponseBase64,
  idpMetadata,
  expectedAudience,
  expectedRecipient,
  pendingRequests,
  clockSkewSeconds = 60,
}) {
  const xml = Buffer.from(samlResponseBase64, 'base64').toString('utf8');
  const doc = parseXmlStrict(xml);
  const responseEl = doc.documentElement;

  if (responseEl.localName !== 'Response') {
    throw new Error(`Expected SAML <Response>, got <${responseEl.localName}>.`);
  }

  const statusCode = elementsByLocalName(responseEl, 'StatusCode')[0]?.getAttribute('Value') || '';
  if (statusCode !== 'urn:oasis:names:tc:SAML:2.0:status:Success') {
    throw new Error(`SAML authentication did not succeed (StatusCode: ${statusCode || 'missing'}).`);
  }

  const assertionEl = directChildrenByLocalName(responseEl, 'Assertion')[0];
  if (!assertionEl) {
    throw new Error('SAML Response contains no <Assertion> element.');
  }

  // Verify every enveloped signature on Response and/or Assertion against IdP metadata certs.
  const responseSig = verifyElementSignature(xml, responseEl, idpMetadata.certificates);
  const assertionSig = verifyElementSignature(xml, assertionEl, idpMetadata.certificates);
  if (!responseSig && !assertionSig) {
    throw new Error('Unsigned SAML Response: neither the Response nor the Assertion carries an XML signature.');
  }

  const responseIssuer = directChildrenByLocalName(responseEl, 'Issuer')[0]?.textContent?.trim() || '';
  const assertionIssuer = directChildrenByLocalName(assertionEl, 'Issuer')[0]?.textContent?.trim() || '';
  const issuer = assertionIssuer || responseIssuer;
  if (idpMetadata.entityId && issuer !== idpMetadata.entityId) {
    throw new Error(`Issuer mismatch: assertion came from "${issuer}", expected "${idpMetadata.entityId}".`);
  }

  // Check Audience restriction.
  const audiences = elementsByLocalName(assertionEl, 'Audience').map((el) => (el.textContent || '').trim());
  if (expectedAudience && audiences.length > 0 && !audiences.includes(expectedAudience)) {
    throw new Error(`Audience mismatch: assertion targeted [${audiences.join(', ')}], expected "${expectedAudience}".`);
  }

  // Check Conditions timestamps with clock skew tolerance.
  const nowMs = Date.now();
  const skewMs = clockSkewSeconds * 1000;
  const conditionsEl = directChildrenByLocalName(assertionEl, 'Conditions')[0];
  const notBefore = conditionsEl?.getAttribute('NotBefore') || null;
  const notOnOrAfter = conditionsEl?.getAttribute('NotOnOrAfter') || null;
  if (notBefore && Date.parse(notBefore) - skewMs > nowMs) {
    throw new Error(`Assertion is not yet valid (NotBefore=${notBefore}).`);
  }
  if (notOnOrAfter && Date.parse(notOnOrAfter) + skewMs <= nowMs) {
    throw new Error(`Assertion has expired (NotOnOrAfter=${notOnOrAfter}).`);
  }

  // Check SubjectConfirmationData (Recipient, NotOnOrAfter, InResponseTo).
  const subjectEl = directChildrenByLocalName(assertionEl, 'Subject')[0];
  const nameIdEl = subjectEl ? elementsByLocalName(subjectEl, 'NameID')[0] : null;
  const nameId = nameIdEl?.textContent?.trim() || '';
  const nameIdFormat = nameIdEl?.getAttribute('Format') || 'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified';
  if (!nameId) {
    throw new Error('SAML Assertion is missing Subject/NameID.');
  }

  const confirmDataEl = subjectEl ? elementsByLocalName(subjectEl, 'SubjectConfirmationData')[0] : null;
  const recipient = confirmDataEl?.getAttribute('Recipient') || responseEl.getAttribute('Destination') || null;
  if (expectedRecipient && recipient && recipient !== expectedRecipient) {
    throw new Error(`Recipient mismatch: assertion addressed to "${recipient}", expected "${expectedRecipient}".`);
  }
  const confirmNotOnOrAfter = confirmDataEl?.getAttribute('NotOnOrAfter') || null;
  if (confirmNotOnOrAfter && Date.parse(confirmNotOnOrAfter) + skewMs <= nowMs) {
    throw new Error(`SubjectConfirmationData expired (NotOnOrAfter=${confirmNotOnOrAfter}).`);
  }

  // Distinguish SP-initiated (matching stored AuthnRequest ID) vs IdP-initiated (unsolicited).
  const inResponseTo = confirmDataEl?.getAttribute('InResponseTo') || responseEl.getAttribute('InResponseTo') || null;
  let initiation = 'idp-initiated';
  if (inResponseTo) {
    if (pendingRequests && pendingRequests.has(inResponseTo)) {
      const pending = pendingRequests.get(inResponseTo);
      pendingRequests.delete(inResponseTo);
      if (pending.expiresAt < nowMs) {
        throw new Error(`AuthnRequest "${inResponseTo}" expired before the SAML Response arrived.`);
      }
      initiation = 'sp-initiated';
    } else if (pendingRequests) {
      throw new Error(`Unknown or replayed InResponseTo "${inResponseTo}". Start sign-in again from the ERP.`);
    }
  }

  const authnStmt = directChildrenByLocalName(assertionEl, 'AuthnStatement')[0];
  const authnInstant = authnStmt?.getAttribute('AuthnInstant') || null;
  const sessionIndex = authnStmt?.getAttribute('SessionIndex') || null;
  const authnContextClassRef = authnStmt
    ? elementsByLocalName(authnStmt, 'AuthnContextClassRef')[0]?.textContent?.trim() || null
    : null;

  // Decode all SAML Attributes.
  const attributes = [];
  for (const attrEl of elementsByLocalName(assertionEl, 'Attribute')) {
    const name = attrEl.getAttribute('Name') || '';
    const values = elementsByLocalName(attrEl, 'AttributeValue').map((v) => (v.textContent || '').trim());
    attributes.push({
      name,
      friendlyLabel: FRIENDLY_ATTR_NAMES[name] || name,
      values,
    });
  }

  const emailAttr =
    attributes.find((a) => a.name.endsWith('/emailaddress') || a.name === 'urn:oid:0.9.2342.19200300.100.1.3')?.values[0] ||
    (nameId.includes('@') ? nameId : null);
  const displayNameAttr =
    attributes.find((a) => a.name.endsWith('/name') || a.name === 'urn:oid:2.16.840.1.113730.3.1.241')?.values[0] ||
    nameId;

  return {
    initiation,
    inResponseTo,
    responseId: responseEl.getAttribute('ID'),
    assertionId: assertionEl.getAttribute('ID'),
    issuer,
    audiences,
    recipient,
    nameId,
    nameIdFormat,
    email: emailAttr,
    displayName: displayNameAttr,
    authnInstant,
    sessionIndex,
    authnContextClassRef,
    notBefore,
    notOnOrAfter,
    attributes,
    signatures: {
      responseSigned: Boolean(responseSig),
      assertionSigned: Boolean(assertionSig),
      algorithm: (assertionSig || responseSig).algorithm,
      certificateSha256: (assertionSig || responseSig).certificateSha256,
      certificateValidTo: (assertionSig || responseSig).certificateValidTo,
    },
    xmlPreview: xml.slice(0, 6000),
  };
}

/**
 * Verifies an HTTP-Redirect query signature from the IdP (used for IdP-initiated SLO).
 */
function verifyRedirectQuerySignature(rawQueryString, paramName, certificates) {
  const params = new Map();
  for (const pair of (rawQueryString || '').split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = decodeURIComponent(eq === -1 ? pair : pair.slice(0, eq));
    const rawVal = eq === -1 ? '' : pair.slice(eq + 1);
    params.set(key, rawVal);
  }
  const msg = params.get(paramName);
  const sigAlgRaw = params.get('SigAlg');
  const sigRaw = params.get('Signature');
  if (!msg || !sigAlgRaw || !sigRaw) return false;

  const sigAlg = decodeURIComponent(sigAlgRaw);
  const nodeAlg = REDIRECT_NODE_ALGS[sigAlg];
  if (!nodeAlg) throw new Error(`Unsupported redirect SigAlg "${sigAlg}".`);

  const signedParts = [`${paramName}=${msg}`];
  if (params.has('RelayState')) signedParts.push(`RelayState=${params.get('RelayState')}`);
  signedParts.push(`SigAlg=${sigAlgRaw}`);
  const payload = signedParts.join('&');
  const signature = Buffer.from(decodeURIComponent(sigRaw), 'base64');

  for (const cert of certificates) {
    const verifier = createVerify(nodeAlg);
    verifier.update(payload, 'utf8');
    if (verifier.verify(cert.pem, signature)) {
      return { verified: true, algorithm: sigAlg, certificateSha256: cert.sha256 };
    }
  }
  throw new Error('HTTP-Redirect SAML signature verification failed against IdP metadata certificates.');
}

/**
 * Parses and verifies an incoming SAML LogoutResponse or LogoutRequest.
 */
export function verifyLogoutMessage({ samlValue, paramName, deflated, rawQueryString, idpMetadata }) {
  const rawBytes = Buffer.from(samlValue, 'base64');
  const xml = deflated ? inflateRawSync(rawBytes).toString('utf8') : rawBytes.toString('utf8');
  const doc = parseXmlStrict(xml);
  const root = doc.documentElement;

  let sigInfo = null;
  if (directChildrenByLocalName(root, 'Signature').length > 0) {
    sigInfo = verifyElementSignature(xml, root, idpMetadata.certificates);
  } else if (deflated && rawQueryString) {
    sigInfo = verifyRedirectQuerySignature(rawQueryString, paramName, idpMetadata.certificates);
  }
  if (!sigInfo) {
    throw new Error(`Unsigned SAML <${root.localName}> rejected.`);
  }

  if (root.localName === 'LogoutResponse') {
    const statusCode = elementsByLocalName(root, 'StatusCode')[0]?.getAttribute('Value') || '';
    return {
      kind: 'LogoutResponse',
      id: root.getAttribute('ID'),
      inResponseTo: root.getAttribute('InResponseTo'),
      statusCode,
      success: statusCode === 'urn:oasis:names:tc:SAML:2.0:status:Success',
      signature: sigInfo,
    };
  }

  if (root.localName === 'LogoutRequest') {
    const nameId = elementsByLocalName(root, 'NameID')[0]?.textContent?.trim() || '';
    const sessionIndex = elementsByLocalName(root, 'SessionIndex')[0]?.textContent?.trim() || null;
    const issuer = directChildrenByLocalName(root, 'Issuer')[0]?.textContent?.trim() || '';
    return {
      kind: 'LogoutRequest',
      id: root.getAttribute('ID'),
      issuer,
      nameId,
      sessionIndex,
      signature: sigInfo,
    };
  }

  throw new Error(`Unexpected SAML SLO root element <${root.localName}>.`);
}

/**
 * Signs a SAML `<Assertion>` or `<Response>` element with RSA-SHA256 + Exclusive C14N.
 * Used by `e2e/walkthrough.mjs --check` to test cryptographic verification offline.
 */
export function signSamlElementForTest(xml, privateKeyPem, certPem, localName = 'Assertion') {
  const signer = new SignedXml({
    privateKey: privateKeyPem,
    publicCert: certPem,
    signatureAlgorithm: SIG_ALG_RSA_SHA256,
    canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
  });
  signer.addReference({
    xpath: `//*[local-name(.)='${localName}']`,
    digestAlgorithm: DIGEST_ALG_SHA256,
    transforms: [
      'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
      'http://www.w3.org/2001/10/xml-exc-c14n#',
    ],
  });
  signer.computeSignature(xml, {
    location: { reference: `//*[local-name(.)='${localName}']/*[local-name(.)='Issuer']`, action: 'after' },
  });
  return signer.getSignedXml();
}
