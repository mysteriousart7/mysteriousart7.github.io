'use strict';

const { isPlacementMockup } = require('./placement-mockups.cjs');

// Shared by the Pages build and background refresh. Never embed signed URLs,
// storage paths, arbitrary remote resources or full-resolution originals.
module.exports = function coverCatalog(rows, local, endpoint) {
  if (!Array.isArray(rows)) throw Error('封面列表格式有误。');
  const byId = new Map(local.map(photo => [photo.id, photo]));
  // An old response or session cache can still contain the former photo paths.
  return rows.filter(row => !isPlacementMockup(row, 'photos')).map(({id, title, artist, description = '', image, small}) => {
    if (!/^[\w-]{1,64}$/.test(id) || ![id, title, artist, description, image].every(s => typeof s === 'string')) {
      throw Error('封面资料不完整。');
    }
    if (image.startsWith('/images/')) {
      const match = byId.get(id);
      if (!match || !/^\.?\/assets\/previews\//.test(match.image)) throw Error('找不到对应的静态封面。');
      ({image, small} = match);
    } else {
      const base = endpoint + '/' + id;
      const version = image.match(/\?v=[0-9a-f-]{36}$/)?.[0];
      if (!version || image !== base + '/large' + version || small !== base + '/small' + version) {
        throw Error('封面链接格式有误。');
      }
    }
    return {id, title, artist, description, image, small};
  });
};
