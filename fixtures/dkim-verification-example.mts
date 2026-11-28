import { createHash, generateKeyPairSync, sign } from 'node:crypto';

/** Synthetic message, with independently specified canonical bytes for the signing operation. */
export function selectedDkimExample(mode: 'relaxed' | 'simple' = 'relaxed', options: { empty?: boolean; lengthTag?: boolean } = {}) {
  const pair = generateKeyPairSync('rsa', { modulusLength: 1024 });
  const key = JSON.stringify({ signingDomain: 'sender.example', selector: 'release',
    publicKeySpkiBase64: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') });
  const from = 'From:  local@sender.example';
  const received = ['Received: first.example', 'Received: second.example'];
  const subject = 'Subject:  confidential test\r\n\tmessage  ';
  const body = options.empty ? '\r\n\r\n' : 'supplied \tbytes \xe9 \t\r\n\r\n';
  const canonicalBody = options.empty ? mode === 'simple' ? '\r\n' : ''
    : mode === 'simple' ? 'supplied \tbytes \xe9 \t\r\n' : 'supplied bytes \xe9\r\n';
  const bodyDigest = createHash('sha256').update(canonicalBody, 'latin1').digest('base64');
  const tags = 'v=1; a=rsa-sha256; d=sender.example; s=release; c=' + mode + '/' + mode
    + '; h=From:Received:Received:Received:Subject:Reply-To; bh=' + bodyDigest
    + (options.lengthTag ? '; l=0' : '') + '; b=';
  const rawSignature = 'DKIM-Signature: ' + tags;
  const payload = mode === 'simple'
    ? [from, received[1], received[0], subject, rawSignature].join('\r\n')
    : ['from:local@sender.example', 'received:second.example', 'received:first.example',
      'subject:confidential test message', 'dkim-signature:' + tags].join('\r\n');
  const signature = sign('sha256', Buffer.from(payload, 'latin1'), pair.privateKey).toString('base64');
  const headers = [rawSignature + '\r\n\t' + signature.slice(0, 72) + '\r\n\t' + signature.slice(72) + '  ',
    from, ...received, subject, 'Authentication-Results: report.example; dkim=pass header.d=sender.example'];
  return { key, headers, body, message: Buffer.from(headers.join('\r\n') + '\r\n\r\n' + body, 'latin1') };
}
