// src/utils/user-emulation.ts
export function getRandomHeaders(webKey: string, sign: any) {
  const userAgents = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
  ];

  const randomUserAgent = userAgents[Math.floor(Math.random() * userAgents.length)];

  return {
    'User-Agent': randomUserAgent,
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Request-Time': sign.time,
    'Signature': sign.sign,
    'ApiKey': webKey,
  };
}