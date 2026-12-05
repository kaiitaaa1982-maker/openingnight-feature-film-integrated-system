// zod の入口。zod を使う所はここから読む。
// zod は初めて形を確かめるときに new Function('') で eval が使えるかを試し、使えれば速い確かめ方を組み立てる。
// 画面の CSP は script-src に 'unsafe-eval' を持たないので、その試しが CSP の違反として毎回数えられる（違反は握りつぶされ、動きは変わらない）。
// jitless にして、試しも組み立ても行わない（Worker も同じ確かめ方になる）。
import {z} from 'zod';

z.config({jitless: true});

export {z};
