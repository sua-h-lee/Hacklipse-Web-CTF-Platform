$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  $("#error").textContent = "";
  if (form.password.value !== form.password2.value) {
    $("#error").textContent = "비밀번호 확인이 일치하지 않아요.";
    return;
  }
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    await api("/api/auth/register", {
      method: "POST",
      body: {
        username: form.username.value.trim(),
        email: form.email.value.trim(),
        password: form.password.value,
      },
    });
    location.href = "/";
  } catch (err) {
    $("#error").textContent = err.message;
  } finally {
    button.disabled = false;
  }
});
