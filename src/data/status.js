/**
 * 数据进度标签。
 *
 * part.yaml 里 status 是流程状态（draft / partial / verified），
 * 摆在页面上时直接写英文对看的人没意义 —— 换个说法：
 * 它想表达的其实是"这条记录核到什么程度了"。
 */
const LABEL = {
  draft: '待补全',
  partial: '部分待核',
  verified: '已核',
}

export function statusLabel(s) {
  return LABEL[s] ?? s ?? ''
}
