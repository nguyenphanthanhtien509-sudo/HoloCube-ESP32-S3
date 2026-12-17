'use strict';
// UI quality 0.95/0.90/0.85/0.75 -> luma Q 94/92/89/85, chroma Q 97/97/97/93.
// Entries call web/media-encoder.js, the code that ships. The screening and grid
// sets that led to these profiles are in commit f816d51.
const final = [];
for (const quality of [0.95, 0.90, 0.85, 0.75]) {
  for (const profile of ['classic', 'aware444', 'aware420']) {
    final.push({ name: `${profile}_q${Math.round(quality * 100)}`, quality, profile });
  }
}

module.exports = { final };
