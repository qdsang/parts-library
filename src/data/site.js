/**
 * 站点级配置。改这里就能改全站，不用翻组件。
 *
 * repo 留空时，顶栏的"反馈问题"会显示为不可点状态 ——
 * 与其猜一个不存在的地址让人点出 404，不如让它诚实地等着配置。
 */
export const site = {
  name: '零件库',
  nameEn: 'PARTS LIBRARY',
  /** GitHub 仓库地址：填写后顶栏“反馈问题”与页脚源码/问题链接自动生效 */
  repo: 'https://github.com/qdsang/parts-library',
  issueHint: '',
}
