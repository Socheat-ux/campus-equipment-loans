async function request(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`/api/admin/borrow-requests${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error("Cannot reach the server. Check your connection and try again."), { status: 0 });
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("auth-expired"));
    if (res.status === 403) window.dispatchEvent(new Event("auth-changed"));
    throw Object.assign(new Error(data?.error ?? "Something went wrong. Try again."), {
      status: res.status,
      fields: data?.fields,
    });
  }
  return data;
}

// search: optional { from, to, item, borrower } for the history report; empty values are left out.
export const listAdminBorrowRequests = (status, due, search = {}) => {
  const query = new URLSearchParams({ status });
  if (due) query.set("due", due);
  for (const [name, value] of Object.entries(search)) if (value?.trim()) query.set(name, value.trim());
  // No slash before "?": Vercel's /api/:path* rewrite does not forward a trailing slash and would serve index.html.
  return request(`?${query}`);
};
export const approveBorrowRequest = (id) =>
  request(`/${encodeURIComponent(id)}/approve`, { method: "POST", body: {} }).then((data) => data.request);
export const rejectBorrowRequest = (id, reason) =>
  request(`/${encodeURIComponent(id)}/reject`, { method: "POST", body: { reason } }).then((data) => data.request);
export const returnBorrowRequest = (id, inspection) =>
  request(`/${encodeURIComponent(id)}/return`, { method: "POST", body: inspection }).then((data) => data.request);
export const cancelBorrowRequestAdmin = (id, reason) =>
  request(`/${encodeURIComponent(id)}/cancel`, { method: "POST", body: reason ? { reason } : {} }).then((data) => data.request);
