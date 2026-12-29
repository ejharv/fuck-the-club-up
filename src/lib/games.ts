/**
 * Party games on the home page, in this order. Each one is its own Cloudflare Worker on a path of
 * this domain, not a page in this app, so link to them with a plain <a>, never next/link.
 * To add a game, add a line.
 */
export const GAMES = [
  { href: "/wrong", name: "Confidently Wrong", tag: "Trivia", blurb: "Strange but true trivia. The best liar wins." },
  { href: "/cards", name: "Shuffle the Club Up", tag: "Cards", blurb: "One deck, everybody's phone. Euchre, Kings, BS, Ride the Bus and more." },
  { href: "/elf", name: "Odd elf out", tag: "Christmas", blurb: "Everyone gets the same word except one of you. Find who's faking it." },
];
