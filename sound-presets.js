/* 环境混响预设表（主进程与各窗口共用）
 *
 * 实现方式参考 XCQ0607/lxserver（Apache-2.0）public/music/js/player/sound-effects.js：
 * 每个环境不是"算法拟声"，而是一条真实录制的卷积脉冲响应（IR），
 * 用 ConvolverNode 与干声并联，main = 干声增益、send = 湿声（卷积后）增益。
 * 这样切换环境只是换 buffer + 两个增益值，听感稳定、CPU 开销恒定。
 *
 * IR 音频取自同一仓库 public/music/assets/medias/filters/（Apache-2.0），
 * 已随包放在 assets/ir/ 下。
 */
(function (root) {
  const SOUND_PRESETS = [
    { id: 'none', name: '关闭', desc: '直通，不做任何空间处理', file: null, main: 1.0, send: 0 },
    { id: 'telephone', name: '电话', desc: '窄带电话音色，几乎全湿', file: 'filter-telephone.wav', main: 0.0, send: 3.0 },
    { id: 'church', name: '教堂', desc: '长混响、大空间', file: 's2_r4_bd.wav', main: 1.8, send: 0.9 },
    { id: 'hall', name: '大厅', desc: '明亮厅堂，尾巴偏长', file: 'bright-hall.wav', main: 0.8, send: 2.4 },
    { id: 'cinema', name: '电影院', desc: '影院 + 餐厅混合空间', file: 'cinema-diningroom.wav', main: 0.6, send: 2.3 },
    { id: 'dining', name: '餐厅', desc: '餐厅混客厅，中距离反射', file: 'dining-living-true-stereo.wav', main: 0.6, send: 1.8 },
    { id: 'living', name: '卫生间', desc: '瓷砖小空间，反射硬', file: 'living-bedroom-leveled.wav', main: 1.6, send: 2.1 },
    { id: 'spreader', name: '室内', desc: '50~65ms 展宽，房间感', file: 'spreader50-65ms.wav', main: 1.0, send: 2.5 },
    { id: 'stereo', name: '立体声', desc: '心形指向展宽', file: 'cardiod-35-10-spread.wav', main: 1.8, send: 0.6 },
    { id: 'matrix1', name: '矩阵混响（1）', desc: '矩阵合成混响 1', file: 'matrix-reverb1.wav', main: 1.5, send: 0.9 },
    { id: 'matrix2', name: '矩阵混响（2）', desc: '矩阵合成混响 2', file: 'matrix-reverb2.wav', main: 1.3, send: 1.0 },
    { id: 'cardiod', name: '心形扩散', desc: '心形指向扩散器', file: 'cardiod-35-10-spread.wav', main: 1.8, send: 0.6 },
    { id: 'magnetic', name: '磁性立体声', desc: '全指向磁性展宽', file: 'tim-omni-35-10-magnetic.wav', main: 1.0, send: 0.2 },
    { id: 'spring', name: '反馈弹簧', desc: '弹簧混响，金属味尾音', file: 'feedback-spring.wav', main: 1.8, send: 0.8 },
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = { SOUND_PRESETS };
  else root.SOUND_PRESETS = SOUND_PRESETS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
