intro();
$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const button = form.querySelector("button");
  button.disabled = true;
  $("#error").textContent = "";
  try {
    await api("/api/auth/login", {
      method: "POST",
      body: { username: form.username.value.trim(), password: form.password.value },
    });
    location.href = "/";
  } catch (err) {
    $("#error").textContent = err.message;
  } finally {
    button.disabled = false;
  }
});
