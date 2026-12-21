'use strict';

// Only these original files changed category. A later upload can reuse a work ID.
const files = new Map([
  ['seed-6DC515BA', 'mo-lu-liu-jin'],
  ['seed-EF62D09B', 'hua-jian'],
  ['seed-AF8412B2', 'guan-zhao']
]);

function isPlacementMockup(work, folder = 'designs') {
  const file = files.get(work?.id);
  return !!file && work.image === '/images/zhimo/' + folder + '/' + file + '.jpeg';
}

module.exports = { isPlacementMockup };
