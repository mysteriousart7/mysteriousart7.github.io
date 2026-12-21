'use strict';

const sharp = require('sharp');

// Photographs also fill the home page. Designs are only displayed as cards.
function settings(photo) {
  return photo ? {width:1200, height:1800, quality:79} : {width:640, height:1800, quality:76};
}

async function preview(input, photo) {
  const {width, height, quality} = settings(photo);
  return sharp(input, {limitInputPixels:60_000_000, failOn:'error'}).autoOrient()
    .resize({width, height, fit:'inside', withoutEnlargement:true})
    .webp({quality, effort:5}).toBuffer();
}

module.exports = {preview, settings};
