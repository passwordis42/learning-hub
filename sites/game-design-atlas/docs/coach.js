import { weeks } from './data/curriculum.js';
import { weekLabel } from './graph.js';
import { checkpointReady, completeRules, downloadFile, ruledLines } from './records.js?v=guided-3';

const fields = [
  ['draft', '我的设计草案', '写出玩家要做的选择，以及你决定的玩法规则。'],
  ['rationale', '我的取舍理由', '这条规则在服务哪个体验？它的代价是什么？'],
  ['evidence', '我的观察或待验假设', '写具体的玩家行为，或你下一轮准备验证的行为。请先去除身份信息。']
];
function textArea(field, label, placeholder, entry, editable, esc) {
  return `<div class="field"><label for="coach-${field}">${label}</label><textarea id="coach-${field}" name="${field}" maxlength="4000" placeholder="${placeholder}" ${editable ? 'required' : 'readonly'}>${esc(entry[field])}</textarea></div>`;
}

function implementationBrief(week, approved) {
  return `# 第 ${week.id} 周 · ${week.title}\n\n## 本次已由学习者确认的规则\n\n${approved.map((rule) => `- ${rule}`).join('\n')}\n\n## 交给开发助手的要求\n\n- 先列修改计划，每个玩法改动逐条对应上面的规则。提交计划后等待我确认。\n- 遇到未决定的状态、数值、碰撞、重置、奖励或边界，问我怎么处理，保留缺项供我补写。\n- 检查模板与引擎的默认行为。发现会影响玩法的代码、组件或默认值，先报告，再由我决定。\n- 交付改动说明和可手动复现的测试步骤。我会亲自在原版和改版里检查边界、观察玩家，再写下取舍依据。\n`;
}

export function mountCoach(container, week, initial, { save, notice, selectWeek, esc }) {
  let record = { ...initial };
  let revision = null;
  let approvalSet = new Set();

  const active = () => container.firstElementChild === root;
  const root = document.createElement('div');
  root.className = 'coach-grid';
  container.replaceChildren(root);

  function canExport() {
    return record.locked && !revision && completeRules([...approvalSet]);
  }

  function checkpointActions() {
    if (revision) return '<button class="primary-button" type="submit">保存本次修改</button><button class="outline-button" type="button" id="cancel-revision">取消修改</button>';
    if (record.locked) return `<button class="outline-button" type="button" id="revise-draft" >修改检查点</button><span class="quiet">✓ 当前版本已保存</span>`;
    return '<button class="primary-button" type="submit">确认是我的设计并保存</button>';
  }

  function render() {
    if (!active()) return;
    const formatted = ruledLines(record.draft);
    root.innerHTML = `
      <div class="coach-column">
        <section class="panel coach-card">
          <h2>我的设计检查点</h2>
          <div class="field"><label for="coach-week">学习周次</label><select id="coach-week">${weeks.map((item) => `<option value="${item.id}" ${item.id === week.id ? 'selected' : ''}>${weekLabel(item.id)} · ${esc(item.title)}</option>`).join('')}</select></div>
          <p class="quiet">${esc(week.evidence)}</p>
          <form id="checkpoint-form">${fields.map((field) => textArea(...field, revision ?? record, !record.locked || Boolean(revision), esc)).join('')}
            <p class="form-hint quiet">需要委托实现时，将每条规则单独写一行，按「触发：…；条件：…；结果：…；例外：…」填写。明确没有条件或例外时可写「无」。</p>
            ${revision ? '<p class="quiet">保存修改后，现有验收会保留为上次验收记录。请为这版设计重新验证。离开本页会舍弃尚未保存的修改。</p>' : ''}
            <div class="form-actions">${checkpointActions()}</div>
            <p id="checkpoint-error" class="form-error quiet" role="status"></p>
          </form>
        </section>
        <section class="panel coach-card">
          <h2>我的验收与复盘</h2>
          <p class="quiet">按本周项目标准亲自完成练习，记下你执行了什么、实际观察到什么，以及你的判断。保存检查点和复盘后，可在课末「本周项目与验收」里标记项目已验收。</p>
          <div class="field"><label for="verification">亲自验证的结果</label><textarea id="verification" maxlength="4000" placeholder="第几版、怎么试、观察到什么、下一步怎么判断" ${revision ? 'readonly' : ''}>${esc(record.verification)}</textarea></div>
          ${record.previousVerification ? `<details class="study-details"><summary>查看上次验收记录</summary><div class="sample-answer"><p>${esc(record.previousVerification)}</p></div></details>` : ''}
          <div class="form-actions"><a class="outline-button" href="#plan/${weekLabel(week.id)}">返回本周课程</a></div>
        </section>
      </div>
      <div class="coach-column">
        <section class="panel coach-card">
          <h2>导出已确认的规则</h2>
          <p class="quiet">导出的文件只包含你选中的规则。本站不会发送你的内容。</p>
          <fieldset class="field-group" ${record.locked && !revision ? '' : 'disabled'}><legend>本次允许实现的规则</legend>${formatted.length ? formatted.map((rule, index) => `<label><input type="checkbox" value="${index}" ${approvalSet.has(rule) ? 'checked' : ''}><span>${esc(rule)}</span></label>`).join('') : '<p class="quiet">在检查点中按四个字段写出规则，再回来逐条确认。</p>'}</fieldset>
          <div class="form-actions"><button class="outline-button" id="export-rules" type="button" ${canExport() ? '' : 'disabled'}>导出确认范围</button></div>
        </section>
      </div>`;
    bind();
  }

  function bind() {
    const find = (selector) => root.querySelector(selector);
    function closeRevision() {
      revision = null;
      render();
      find('#revise-draft').focus();
    }

    find('#coach-week').addEventListener('change', (event) => selectWeek(Number(event.target.value)));
    find('#checkpoint-form').addEventListener('input', (event) => {
      if (!fields.some(([field]) => field === event.target.name)) return;
      if (revision) {
        revision[event.target.name] = event.target.value;
        return;
      }
      record = { ...record, [event.target.name]: event.target.value };
      save(record);
    });
    find('#checkpoint-form').addEventListener('submit', (event) => {
      event.preventDefault();
      if (record.locked && !revision) return;
      if (!checkpointReady(revision ?? record)) {
        find('#checkpoint-error').textContent = '请先具体写出三个字段，每项至少四个有效字符。';
        return;
      }
      if (revision) {
        const changed = fields.some(([field]) => revision[field].trim() !== record[field].trim());
        if (changed) {
          record = {
            ...record, ...revision,
            previousVerification: record.verification.trim() ? record.verification : (record.previousVerification ?? ''),
            verification: '', complete: false
          };
          approvalSet.clear();
          save(record);
        }
        closeRevision();
        notice(changed ? '已保存新版本。请为本版记录验收结果。' : '检查点保持不变，现有验收已保留。');
        return;
      }
      record = { ...record, locked: true };
      save(record);
      render();
      find('#revise-draft').focus();
      notice('检查点已保存。');
    });
    find('#revise-draft')?.addEventListener('click', () => {
      revision = Object.fromEntries(fields.map(([field]) => [field, record[field]]));
      render();
      find('#coach-draft').focus();
    });
    find('#cancel-revision')?.addEventListener('click', closeRevision);
    find('#verification').addEventListener('input', (event) => {
      record = { ...record, verification: event.target.value, complete: false };
      save(record);
    });
    find('.field-group')?.addEventListener('change', (event) => {
      const rule = ruledLines(record.draft)[Number(event.target.value)];
      if (event.target.checked) approvalSet.add(rule);
      else approvalSet.delete(rule);
      render();
      find(`.field-group input[value="${event.target.value}"]`)?.focus();
    });
    find('#export-rules')?.addEventListener('click', () => {
      const lines = [...approvalSet];
      if (canExport()) {
        downloadFile(implementationBrief(week, lines), `week-${weekLabel(week.id)}-approved-rules.md`, 'text/markdown;charset=utf-8');
      }
    });
  }

  render();
}
