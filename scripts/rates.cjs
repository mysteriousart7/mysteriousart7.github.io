'use strict';

// Public prices are keyed by the permanent profile ID, independently of display names.
const rates = Object.freeze({zhimo:2000, uu:1800, muheng:1500, yuqi:1400});
const largeWorkNote = '包小臂、整条手臂、整条腿或满背等大面积作品，费用可以单独沟通。';
function formatRate(id) {
  return Object.hasOwn(rates, id) ? '人民币 ' + rates[id] + ' 元/小时' : '';
}

module.exports = {rates, formatRate, largeWorkNote};
