// 新規登録フォームの入力チェック（送信前に画面上で確認する）

const registerForm = document.getElementById('register-form');
const formError = document.getElementById('form-error');

function showFormError(message, field) {
    formError.textContent = message;
    formError.classList.remove('hidden');

    if (field) field.focus();
}

registerForm.addEventListener('submit', function (event) {
    const email = document.getElementById('email');
    const password = document.getElementById('password');
    const passwordConfirm = document.getElementById('password-confirm');
    const agree = document.getElementById('agree');

    formError.classList.add('hidden');

    let message = '';
    let field = null;

    if (!email.value.trim() || !email.validity.valid) {
        message = 'メールアドレスを正しく入力してください。';
        field = email;
    } else if (password.value.length < 6) {
        message = 'パスワードは6文字以上で入力してください。';
        field = password;
    } else if (password.value !== passwordConfirm.value) {
        message = 'パスワード（確認）が一致しません。';
        field = passwordConfirm;
    } else if (!agree.checked) {
        message = '利用規約およびプライバシーポリシーへの同意が必要です。';
        field = agree;
    }

    if (message) {
        event.preventDefault();
        showFormError(message, field);
    }
});
