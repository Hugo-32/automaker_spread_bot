// src/utils/user-emulation.ts
const acceptLanguages = [
	'ru,en;q=0.9,ru-RU;q=0.8,en-US;q=0.7,ak;q=0.6,en-AU;q=0.5',
]

function getRandomElement(arr) {
	return arr[Math.floor(Math.random() * arr.length)]
}
export function getRandomHeaders(webKey: string, sign: any) {
  const userAgents = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
  ];

  const randomUserAgent = userAgents[Math.floor(Math.random() * userAgents.length)];

  return {
    accept: '*/*',
    'accept-language': getRandomElement(acceptLanguages),
    authorization: webKey,
    'Content-Type': 'application/json',
    'x-kl-ajax-request': 'Ajax_Request',
		'x-mxc-nonce': sign.time,
		'x-mxc-sign': sign.sign,
    'User-Agent': randomUserAgent,
  };
}