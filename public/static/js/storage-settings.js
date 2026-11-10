$(function () {
    const $status = $('#storage-status');
    const $select = $('#storage-backend');
    const $password = $('#storage-admin-password');
    const load = () => $.get('/api/admin/storage').done((result) => {
        $select.val(result.activeBackend);
        const labels = { r2: 'Cloudflare R2', webdav: 'WebDAV' };
        $status.text(`当前：${labels[result.activeBackend]}；可用：${result.configuredBackends.map((key) => labels[key]).join('、') || '未配置'}`);
        $select.find('option').each(function () {
            $(this).prop('disabled', !result.configuredBackends.includes(this.value));
        });
    }).fail(() => $status.text('无法读取设置；请确认已配置 D1。'));

    $('#save-storage-backend').on('click', () => {
        const password = $password.val();
        if (!password) { $status.text('请输入管理密码。'); return; }
        $.ajax({ url: '/api/admin/storage', method: 'PUT', contentType: 'application/json',
            data: JSON.stringify({ backend: $select.val(), password }) })
            .done(() => {
                $password.val('');
                $status.text('存储后端已切换，正在刷新歌曲列表…');
                load();
                if (window.PlayerObj && typeof window.PlayerObj.getMusicList === 'function') window.PlayerObj.getMusicList();
                else window.location.reload();
            })
            .fail((xhr) => $status.text(xhr.responseJSON?.error || '切换失败，请检查配置和管理密码。'));
    });
    load();
});
