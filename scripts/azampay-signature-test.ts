// Checks AzamPay callback signature verification (RSA SHA-256, PKCS#1 v1.5 over
// {utilityref}{externalreference}{transactionstatus}{operator}), as documented by AzamPay.
import crypto from 'crypto';
import { verifyAzamSignature } from '../server/payments/gateways.ts';

let passed = 0;
const ok = (cond: boolean, name: string) => {
  if (!cond) {
    console.error('FAIL', name);
    process.exit(1);
  }
  passed++;
  console.log('PASS', name);
};

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const otherPem = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
const sign = (b: Record<string, string>) =>
  crypto.sign('sha256', Buffer.from(`${b.utilityref}${b.externalreference}${b.transactionstatus}${b.operator}`), privateKey).toString('base64');

const cb: Record<string, string> = {
  utilityref: 'pi_abc123',
  externalreference: 'pg-ref-001',
  transactionstatus: 'success',
  operator: 'Airtel',
  amount: '900000'
};
cb.signature = sign(cb);

ok(verifyAzamSignature(cb, pem), 'genuine AzamPay signature accepted');
ok(!verifyAzamSignature({ ...cb, transactionstatus: 'failure' }, pem), 'changed status rejected');
ok(!verifyAzamSignature({ ...cb, utilityref: 'pi_other' }, pem), 'changed reference rejected');
ok(!verifyAzamSignature(cb, otherPem), 'signature from another key rejected');
ok(!verifyAzamSignature({ ...cb, signature: '' }, pem), 'missing signature rejected');
ok(!verifyAzamSignature({ ...cb, signature: 'not base64 !!' }, pem), 'garbage signature rejected');
console.log(`=== ALL ${passed} AZAMPAY SIGNATURE CHECKS PASSED ===`);
