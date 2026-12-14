# 给线上站点加一道密码（照着做，约 3 分钟）

## 为什么要做

你现在用的是 `https://www.kuangru52.eu.org:5174/`，HTTPS 和反代都是对的，但**没有任何身份验证**。实测结果：

- `GET /api/backup/cards` → `200`，18KB，你的全部书签被任何人直接下载
- `POST /api/restore/cards` → 接口正常受理（回的是数据格式错误 `400`，不是 `401`）

也就是说，别人不光能看，还能**用备份覆盖你的数据**。这些 `/api/*` 接口在应用内部不校验身份（应用里的 admin 登录只挡前端页面），所以只在反代这一层一次性挡住最省事、也最彻底。

---

## 第 0 步：先备份 nginx 配置（出问题能退回去）

```bash
sudo cp -a /etc/nginx /root/nginx-backup-$(date +%F)
```

记下这个目录名（形如 `/root/nginx-backup-2026-12-14`），第 7 步要用。

## 第 1 步：找到现在这个站点的配置文件

```bash
sudo nginx -T | grep -n "listen.*5174"
```

输出大概长这样，冒号前面就是文件名：

```
/etc/nginx/sites-enabled/auranav:12:    listen 5174 ssl http2;
```

## 第 2 步：在那个文件里加 4 行

```bash
sudo nano /etc/nginx/sites-enabled/auranav
```

找到 `listen 5174 ...` 所在的那个 `server { ... }` 块，在 `server_name` 那行**下面**粘贴这 4 行：

```nginx
client_max_body_size 160m;
auth_basic           "AuraNav";
auth_basic_user_file /etc/nginx/.htpasswd;
add_header Strict-Transport-Security "max-age=31536000" always;
```

这 4 行分别管：

| 行 | 作用 |
| --- | --- |
| `auth_basic` / `auth_basic_user_file` | 打开密码验证，并指定密码文件位置 —— **这是核心** |
| `client_max_body_size 160m` | 反代默认只允许 1MB 请求体，不改的话上传壁纸、还原备份会直接 `413` |
| `add_header Strict-Transport-Security` | 让浏览器以后只走 HTTPS |

保存退出：`Ctrl+O` → 回车 → `Ctrl+X`。

> 别整段替换你的配置，只插这 4 行。你的证书路径、`proxy_pass` 这些都保持原样最安全。

## 第 3 步：设置用户名和密码

```bash
printf 'wan:%s\n' "$(openssl passwd -apr1 '把这里换成你的密码')" | sudo tee /etc/nginx/.htpasswd
sudo chown root:www-data /etc/nginx/.htpasswd && sudo chmod 640 /etc/nginx/.htpasswd
```

- `wan` 是用户名，可以改成你想要的
- 密码用**单引号**包住；密码里不要带 `$`、`#`、`!`（会被 shell 吃掉，导致怎么输都进不去）

## 第 4 步：检查并生效

```bash
sudo nginx -t && sudo systemctl reload nginx
```

必须看到这两行才可以继续：

```
nginx: configuration file /etc/nginx/nginx.conf syntax is ok
nginx: configuration file /etc/nginx/nginx.conf test is successful
```

报错就别 reload，直接走第 7 步回滚。

## 第 5 步：验证

手机或电脑浏览器打开 `https://www.kuangru52.eu.org:5174/`：应该先弹出一个用户名密码框，输对了才进页面。

命令行也可以确认：

```bash
curl -I https://www.kuangru52.eu.org:5174/
```

第一行是 `HTTP/2 401` 就对了。

## 第 6 步（顺手，可选）

`deploy/docker-compose.yml` 是我改好的版本，比原来的多做了一件事：把端口从 `"5173:5173"` 改成 `"127.0.0.1:5173:5173"`，让 5173 只在本机可访问，外网只能走有密码的 5174。

- 你现在的 5173 从外网已经连不上了（防火墙/安全组挡住了），所以**不改也能用**；改了是"万一哪天安全组被放开也不至于裸奔"。
- 另外把 `ADMIN_PASSWORD=admin123` 改成你自己的密码 —— 应用内的 admin 口令虽然是第二道锁，但默认值没必要留着。

要用的话，和你项目根目录原有的 `docker-compose.yml` 对比一下，只改这两处即可（不用整个替换）。

---

## 第 7 步：万一站点挂了，一键回滚

```bash
sudo rm -rf /etc/nginx
sudo cp -a /root/nginx-backup-2026-12-14 /etc/nginx
sudo nginx -t && sudo systemctl reload nginx
```

（把日期换成第 0 步生成的目录名，用 `ls /root | grep nginx-backup` 可以查到。）

---

## 如果你用的是 Nginx Proxy Manager（网页后台管理反代）

那就完全不用碰文件：

1. 打开 NPM 后台 → `Hosts` → `Proxy Hosts`
2. 找到 5174 那条 → 右边 `Edit`
3. 切到 `Access List` 标签（有的版本在 `Advanced` 里）
4. 新建一个 Access List，`Authorization` 填用户名密码，其他留空 → Save
5. 回到 Proxy Host 选中这个 Access List → Save

改完同上验证：浏览器打开要弹框。

---

## 常见问题

**输对了密码还是一直弹框**
八成是密码里有 `$`、`#`、`!` 被 shell 解释了。重新跑第 3 步，用纯字母数字密码试一次。

**上传壁纸 / 还原备份报 413**
`client_max_body_size 160m;` 没加，或者加到了 `server` 块外面。它必须在 `server { }` 或 `location { }` 里面。

**加了密码后 `/data/` 下的图标、壁纸还显示吗**
显示。浏览器会带上刚输入的凭据去取图片。但如果你把图片链接贴到别的地方给别人看，对方会被拦 —— 这是预期的。

**微信 / QQ 内置浏览器不弹框**
内置浏览器对 Basic Auth 支持不好，用系统浏览器（Chrome / Safari / Edge）打开。

**应用里还要不要登录**
要。反代密码是"进大门"，应用内 admin 是"开房间"，两道都留着更稳。
