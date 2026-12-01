// Calls /api/equipment. The server only accepts JSON bodies (photos excepted) and requires an administrator session.
async function request(path, { method = "GET", body, type } = {}) {
  let res;
  try {
    res = await fetch(`/api/equipment${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": type ?? "application/json" },
      body: body === undefined || type ? body : JSON.stringify(body), // a photo goes as the file itself, not JSON
    });
  } catch {
    throw Object.assign(new Error("Cannot reach the server. Check your connection and try again."), { status: 0 });
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("auth-expired"));
    // The role may have changed since sign-in, so refresh who the user is and let the page guards react.
    if (res.status === 403) window.dispatchEvent(new Event("auth-changed"));
    throw Object.assign(new Error(data?.error ?? "Something went wrong. Try again."), {
      status: res.status,
      fields: data?.fields,
    });
  }
  return data;
}

// No trailing slash: Vercel's /api/:path* rewrite does not match /api/equipment/ (trailing slash) and would serve index.html instead.
export const listEquipment = () => request("").then((data) => data.equipment);
export const getEquipment = (id) => request(`/${encodeURIComponent(id)}`).then((data) => data.equipment);
export const createEquipment = (input) => request("", { method: "POST", body: input }).then((data) => data.equipment);
export const updateEquipment = (id, input) =>
  request(`/${encodeURIComponent(id)}`, { method: "PUT", body: input }).then((data) => data.equipment);
export const deleteEquipment = (id) => request(`/${encodeURIComponent(id)}`, { method: "DELETE" });
export const uploadEquipmentImage = (id, file) =>
  request(`/${encodeURIComponent(id)}/image`, { method: "PUT", body: file, type: file.type }).then((data) => data.equipment);
export const deleteEquipmentImage = (id) => request(`/${encodeURIComponent(id)}/image`, { method: "DELETE" });

// Runs after the item itself was saved. photo is { file, remove }; resolves to the item with its new imageUrl.
export const applyPhoto = (item, photo) =>
  photo.file
    ? uploadEquipmentImage(item.id, photo.file)
    : photo.remove
      ? deleteEquipmentImage(item.id).then(() => ({ ...item, imageUrl: null }))
      : Promise.resolve(item);
