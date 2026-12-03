// 이메일 주소의 흔한 도메인 오타를 찾아 고친 주소를 제안한다. 등록을 막지는 않는다.

/** 학생이 주로 쓰는 메일 도메인 */
const COMMON_DOMAINS = [
  "gmail.com",
  "naver.com",
  "daum.net",
  "hanmail.net",
  "kakao.com",
  "nate.com",
  "gachon.ac.kr",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
];

/** 흔한 도메인과 비슷하게 생겼지만 실제로 있는 도메인. 오타로 보지 않는다. */
const REAL_LOOKALIKES = new Set(["mail.com", "email.com", "ymail.com", "gmx.com", "me.com", "live.com", "msn.com", "outlook.kr", "hotmail.co.kr", "live.co.kr"]);

/** 글자를 넣기·빼기·바꾸기·이웃한 두 글자 자리바꿈으로 고칠 때 필요한 횟수 */
function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/** 도메인이 흔한 도메인의 오타로 보이면 고친 주소를 돌려준다. 아니면 null. */
export function suggestEmail(input: string): string | null {
  const email = input.trim();
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();
  if (COMMON_DOMAINS.includes(domain) || REAL_LOOKALIKES.has(domain)) return null;
  // 이름은 맞고 끝자리만 다른 경우 (hanmail.com → hanmail.net, daum.com → daum.net)
  const name = domain.split(".")[0];
  const sameName = COMMON_DOMAINS.find((known) => known.split(".")[0] === name);
  if (sameName) return `${local}@${sameName}`;
  let best: string | null = null;
  let bestDistance = 3;
  for (const known of COMMON_DOMAINS) {
    const distance = editDistance(domain, known);
    if (distance < bestDistance) {
      best = known;
      bestDistance = distance;
    }
  }
  return best ? `${local}@${best}` : null;
}
