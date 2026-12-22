// Reads the numbered rows of the plan and invoice forms (items.0.label, installments.0.dueDate …).

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};

function rowCount(fd: FormData, prefix: string): number {
  let max = -1;
  for (const k of fd.keys()) {
    const m = k.startsWith(`${prefix}.`) ? /^\w+\.(\d{1,3})\./.exec(k) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

export function itemRows(fd: FormData) {
  return Array.from({ length: rowCount(fd, "items") }, (_, i) => ({
    label: str(fd, `items.${i}.label`),
    amount: str(fd, `items.${i}.amount`),
    scholarshipApplies: fd.has(`items.${i}.scholarship`),
  }));
}

export function shareRows(fd: FormData) {
  return Array.from({ length: rowCount(fd, "installments") }, (_, i) => ({ dueDate: str(fd, `installments.${i}.dueDate`), percent: str(fd, `installments.${i}.percent`) }));
}
