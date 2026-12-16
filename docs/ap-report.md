# AP station reporting（下级 AP 无线站上报）

软路由本身没有 Wi-Fi、下级挂一台 AP（例如小米路由 AP 模式）时，
软路由只能看到所有设备都从 LAN 口进来，分不清有线还是无线。
装上这个小脚本后，AP 每 20 秒把自己关联的无线站
（MAC / SSID / 频段 / 信号 / Wi-Fi 代际）上报给软路由，Prism 仪表盘合并后
就能准确区分：上报名单里的显示「Wi-Fi · 频段 / SSID · 信号 · AP 名」，
不在名单里、又确实在 LAN 上活跃的判定为有线。

拓扑示例（下文按此地址写，换成你自己的即可）：

```
光猫 → 软路由 PPPoE 拨号 (ImmortalWrt, 192.168.100.1, 无 Wi-Fi)
     → 小米路由 AP 模式 (ImmortalWrt, 192.168.100.2)
     → 手机 / iPad / 电视等无线设备
```

## 1. 软路由上生成令牌

系统 → Prism 主题设置 → 自定义 → **AP 站点上报**，点「生成令牌」，
把令牌复制下来。没生成令牌时接收端是关闭的，任何上报都会被拒绝。

也可以用命令行：

```sh
ssh root@192.168.100.1
uci set prism.ap_report=ap_report
uci set prism.ap_report.token="$(cat /proc/sys/kernel/random/uuid /proc/sys/kernel/random/uuid | tr -d '-\n' | cut -c 1-48)"
uci commit prism
uci get prism.ap_report.token
```

## 2. 小米 AP 上安装脚本

脚本随主题发布在软路由的静态目录里，在 AP 上直接下载：

```sh
ssh root@192.168.100.2
wget -O /usr/bin/prism-ap-report \
  http://192.168.100.1/luci-static/prism/ap-report.sh
chmod +x /usr/bin/prism-ap-report
cat > /etc/prism-ap-report.conf <<'EOF'
ROUTER=192.168.100.1
TOKEN=<第 1 步生成的令牌>
AP_NAME=xiaomi-ap
INTERVAL=20
EOF
chmod 600 /etc/prism-ap-report.conf
```

先看采集到的名单（只打印、不发送；无输出且退出码 0 表示
确实读到了 AP 接口、当前零个无线站，退出码非 0 表示采集失败）：

```sh
prism-ap-report collect
```

再手动测一次上报（无输出、退出码 0 即成功）：

```sh
prism-ap-report once && echo OK
```

## 3. 让它常驻

装成服务（推荐，开机自启、挂了自动拉起）：

```sh
wget -O /etc/init.d/prism-ap-report \
  http://192.168.100.1/luci-static/prism/ap-report.init
chmod +x /etc/init.d/prism-ap-report
/etc/init.d/prism-ap-report enable
/etc/init.d/prism-ap-report start
```

或者用 cron 每分钟跑一次（`crontab -e` 加一行）：

```
* * * * * /usr/bin/prism-ap-report once
```

## 4. 验证

打开软路由的 Prism 仪表盘 → 客户端：连小米 AP 的设备应显示
「Wi-Fi · 5 GHz / SSID · -xx dBm · xiaomi-ap」，有线设备显示「有线」，
拓扑的 LAN / Wi-Fi 计数也随之分开。有线/无线页签计数同步生效。

## 说明与边界

- **多台 AP**：每台都装脚本，`AP_NAME` 取不同名字即可
  （只允许字母、数字、`-`、`_`），令牌共用同一个。
- **有线判定前提**：新鲜的上报名单被当作该 AP 的完整无线名单。
  如果还有没装脚本的 AP，它下面的无线设备会被误判为有线；
  要么都装上，要么关掉上报（设置页「关闭」或删令牌）回到
  「未知 / 经 AP」。
- **时效**：上报超过 180 秒没更新就自动失效，仪表盘回到
  「未知 / 经 AP」，不会拿旧名单冒充。AP 关机、脚本停了都一样。
- **安全**：上报走局域网明文 HTTP，令牌以
  `Authorization: Bearer <令牌>` 头发送，只用来挡住无关设备
  乱写名单，不要把令牌发给别人；怀疑泄露就在设置页重新生成，
  然后更新 AP 上的配置。接收端对每行数据都做校验，
  最多收 256 台站、64 KB。
- **403 排查**：令牌两边一致却仍 403，多半是 AP 上的脚本太旧——
  旧版用自定义头 `X-Prism-Token` 发送，而 uhttpd 只把白名单内
  的请求头传给 CGI，自定义头到不了接收端。主题升级后在 AP 上
  重新下载脚本（第 2 步的 `wget` + `chmod +x`，配置不用改），
  再跑 `prism-ap-report once && echo OK`。
- **数据来源**：脚本优先用 `iw dev` 枚举接口（兼容高通 wl
  驱动的 `wl0-ap0` / `wl1-ap0`，这类接口没有 sysfs phy80211
  链接）再 `iw dev <接口> station dump`，`iw` 采不到站时
  合并 `ubus call iwinfo assoclist` 的结果。确实读到 AP 接口
  且没有无线站时上报空名单（清空旧名单）；**采集失败**
  （`iw`/`ubus` 都读不到、找不到 AP 接口）时**不上报**，
  保留软路由上的旧名单直至过期回到「未知 / 经 AP」——
  空名单会被当作完整无线名单，误发会把所有客户端判成有线。
  接收端接受无 `Content-Length` 的空 body——BusyBox wget
  对空 `--post-data` 不带该头，旧版接收端会因此回 400；
  脚本发送时走临时文件（`--data-binary @文件` /
  `--post-file`），避免 tab/换行 TSV 在命令行参数里被改写。
  只上报 MAC / SSID / 频段 / 信号，不上报流量内容。
- **全显有线排查**：上报成功但仪表盘无线终端为 0，先在 AP 上
  跑 `prism-ap-report collect` 看名单是否为空，再在软路由看
  `/tmp/prism-ap/<AP_NAME>.tsv` 是否只有表头。名单为空多半是
  AP 上脚本太旧（主题升级后重新下载脚本，配置不用改），或
  服务环境 PATH 里没有 `iw` 所在的 sbin 目录（新版脚本已
  自行补 PATH）。`prism-ap-report once` 会打印路由器实际收到
  的站数（`router accepted report: ok <站数>`），collect 有站
  但这里是 `ok 0` 说明名单在发送途中被弄空；接收端对
  「非空但零行有效」的 body 直接回 400 且保留旧名单，不再
  误清。脚本还会声明采集站数（`&n=`），接收端核对实际收到
  的站数，不一致（空 body / 截断）同样回 400 保旧名单，脚本
  随即换一种发送方式（curl → uclient-fetch → wget）重试，
  直到路由器回复的站数与采集一致才算成功。若 tsv 里有站但仪表盘仍不显示，在软路由跑
  `ubus call luci.prism_dashboard ap_stations` 看后端输出，
  并确认主题升级后已重启 rpcd（新版 uci-defaults 会在升级时
  自动重启 rpcd 并清 LuCI 缓存；旧版升级后需手动
  `/etc/init.d/rpcd restart` 或重启路由器，ACL 新方法才生效）。
  软路由时钟回拨（NTP 同步等）会让 tsv 头部时间戳落在未来，
  后端已按文件 mtime 判新鲜度，不会因此丢弃名单。
- 软路由自己带 Wi-Fi 时不需要这个功能，仪表盘直接读本机
  assoclist；两者同时存在时本机数据优先。
