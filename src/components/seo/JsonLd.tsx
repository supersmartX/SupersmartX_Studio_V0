'use client';

import { useCspNonce } from './CspNonce';

type JsonLdProps = {
  data: Record<string, unknown> | Array<Record<string, unknown>>;
  /** Overrides the nonce from CspNonceProvider; the root layout supplies both paths. */
  nonce?: string;
};

export function JsonLd({ data, nonce }: JsonLdProps) {
  const contextNonce = useCspNonce();
  const json = Array.isArray(data) ? data : [data];
  return (
    <>
      {json.map((item, i) => (
        <script
          key={i}
          type="application/ld+json"
          nonce={nonce ?? contextNonce}
          dangerouslySetInnerHTML={{ __html: JSON.stringify(item).replace(/</g, '\\u003c') }}
        />
      ))}
    </>
  );
}
