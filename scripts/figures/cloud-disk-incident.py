#!/usr/bin/env python3
"""Render incident evidence figures from the checked-in measurements (matplotlib)."""

import json
from pathlib import Path
import argparse
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.patches import FancyBboxPatch

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "posts/杂谈/记录一次云服务器"
BG = "#f8fafc"
TEXT = "#243348"
MUTED = "#62748b"
BLUE = "#3978ae"
GREEN = "#308774"
RED = "#b35d54"
GIB = 1024 ** 3


def setup_font(font_path):
    font_manager.fontManager.addfont(font_path)
    plt.rcParams.update({
        "font.family": font_manager.FontProperties(fname=font_path).get_name(),
        "font.size": 12,
        "axes.unicode_minus": False,
        "text.color": TEXT,
        "axes.labelcolor": MUTED,
        "xtick.color": MUTED,
        "ytick.color": TEXT,
        "savefig.facecolor": BG,
    })


def canvas(title, subtitle, size=(12, 7)):
    fig = plt.figure(figsize=size, facecolor=BG)
    fig.text(.055, .93, title, fontsize=23, fontweight="bold")
    fig.text(.055, .875, subtitle, fontsize=11, color=MUTED)
    return fig


def box(ax, x, y, w, h, title, body, fill="#eaf2fa"):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.014",
                               linewidth=1.1, edgecolor="#c5d3e2", facecolor=fill))
    ax.text(x + w / 2, y + h * .72, title, ha="center", va="center",
            fontsize=14, fontweight="bold")
    ax.text(x + w / 2, y + h * .32, body, ha="center", va="center",
            fontsize=11, linespacing=1.65, color=MUTED)


def arrow(ax, start, end, color=BLUE):
    ax.annotate("", xy=end, xytext=start,
                arrowprops={"arrowstyle": "-|>", "lw": 1.8, "color": color,
                            "shrinkA": 3, "shrinkB": 3})


def save(fig, name):
    path = OUTPUT / name
    fig.savefig(path, dpi=175, bbox_inches="tight")
    plt.close(fig)
    print(path)


def cause_figure():
    fig = canvas("从登录 503 到磁盘写满", "2026-12-21 · 上排为本次故障证据，下排为实际登录代码路径", (13, 8))
    ax = fig.add_axes([.045, .10, .91, .70])
    ax.set(xlim=(-.03, 1.03), ylim=(0, 1))
    ax.axis("off")
    xs = [.01, .265, .52, .775]
    causes = [
        ("历史发布持续累积", "139 个 release 目录\n应用镜像 / 构建缓存", "#eaf2fa"),
        ("根文件系统写满", "df /：使用率 100%\n可用空间 0", "#fff2dd"),
        ("PostgreSQL PANIC", "checkpoint 临时文件写入失败\nNo space left on device", "#f9e9e6"),
        ("登录接口返回 503", "数据库与 API 不健康\n服务暂时不可用", "#f9e9e6"),
    ]
    for x, (title, body, fill) in zip(xs, causes):
        box(ax, x, .68, .20, .23, title, body, fill)
    for x in xs[:-1]:
        arrow(ax, (x + .20, .795), (x + .255, .795))
    ax.text(.01, .58, "为什么登录也需要写磁盘？", fontsize=15, fontweight="bold")
    login = [
        ("HTTP API", "校验 username / password\n调用 LoginAccount", "#eaf2fa"),
        ("限流与凭据校验", "先更新 account_login_limits\n再读取并验证密码", "#eaf2fa"),
        ("DB Transaction", "事务 advisory lock + FOR UPDATE\n写入 sessions / user_events", "#edf5f1"),
        ("PostgreSQL", "独立数据库组件\n事务提交需要持久化写入", "#edf5f1"),
    ]
    for x, (title, body, fill) in zip(xs, login):
        box(ax, x, .19, .20, .25, title, body, fill)
    for x in xs[:-1]:
        arrow(ax, (x + .20, .315), (x + .255, .315), GREEN)
    ax.text(.52, .09, "锁：pg_advisory_xact_lock(7102027)\n行锁：account_credentials ... FOR UPDATE",
            fontsize=10, color=MUTED, linespacing=1.6)
    fig.text(.055, .035, "代码依据：internal/httpapi/account.go · internal/store/account.go · internal/httpapi/api.go",
             fontsize=10, color=MUTED)
    save(fig, "incident-chain.png")


def consumers_figure(data):
    before = data["before_cleanup"]
    fig = canvas("主要空间消耗来自发布与镜像", "实测阶段：应急释放空间后、历史版本清理前 · 单位 GiB（1 GiB = 2^30 字节）")
    ax = fig.add_axes([.27, .25, .64, .51], facecolor=BG)
    values = [before["containerd_bytes"] / GIB, before["releases_bytes"] / GIB,
              before["logs_bytes"] / GIB]
    names = ["/var/lib/containerd", "/opt/dblog/releases", "/var/log"]
    bars = ax.barh(names[::-1], values[::-1], color=["#c2d9df", "#9abddc", BLUE], height=.53)
    ax.set_xlim(0, max(values) * 1.22)
    ax.set_xlabel("GiB")
    ax.spines[["top", "right", "left"]].set_visible(False)
    ax.spines["bottom"].set_color("#d5dee8")
    ax.tick_params(axis="y", length=0, pad=12)
    ax.grid(axis="x", alpha=.16)
    ax.set_axisbelow(True)
    for rect, value in zip(bars, values[::-1]):
        ax.text(value + .6, rect.get_y() + rect.get_height() / 2,
                f"{value:.2f} GiB", va="center", fontsize=13, color=TEXT)
    fig.text(.055, .17, f"数据库 dblog：{before['database_bytes'] / 1024 ** 2:.1f} MiB"
             f"    ·    public 表数量：{before['public_tables']}", fontsize=13, color=GREEN)
    fig.text(.055, .10, "containerd 存放镜像内容与解包快照；镜像列表和构建缓存统计可能重叠，不能重复相加。",
             fontsize=10, color=MUTED)
    fig.text(.055, .055, "数据来自服务器 df、du 与 pg_database_size；此图不是故障发生时的连续监控曲线。",
             fontsize=10, color=MUTED)
    save(fig, "disk-consumers.png")


def recovery_figure(data):
    before, after = data["before_cleanup"], data["after_cleanup"]
    fig = canvas("清理后的真实变化", "2026-12-21 · 三个离散测量阶段，无插值；版本数量以目录清点为准")
    ax = fig.add_axes([.10, .29, .47, .46], facecolor=BG)
    values = [0, before["available_bytes"] / GIB, after["available_bytes"] / GIB]
    labels = ["故障时", "应急释放后", "版本清理后"]
    bars = ax.bar(labels, values, color=["#deb0a9", "#e9c98c", "#80bbaa"], width=.50)
    top = max(values) * 1.25
    ax.set_ylim(0, top)
    ax.set_ylabel("根文件系统可用空间 / GiB")
    ax.spines[["top", "right"]].set_visible(False)
    ax.spines[["bottom", "left"]].set_color("#d5dee8")
    ax.grid(axis="y", alpha=.16)
    ax.set_axisbelow(True)
    for rect, value, percent in zip(bars, values, [100, before["use_percent"], after["use_percent"]]):
        ax.text(rect.get_x() + rect.get_width() / 2, value + top * .035,
                f"{value:.2f} GiB\n使用率 {percent}%", ha="center", va="bottom", fontsize=12)
    fig.text(.67, .69, "发布目录", fontsize=13, color=MUTED)
    fig.text(.67, .60, f"{before['release_count']} → {after['release_count']}",
             fontsize=31, fontweight="bold", color=BLUE)
    fig.text(.67, .49, f"删除旧镜像标签 {data['cleanup']['deleted_image_tags']} 个",
             fontsize=14)
    fig.text(.67, .40, "保留当前版 + 最近一个旧版\n保留两版实际使用的应用镜像",
             fontsize=11, color=MUTED, linespacing=1.8)
    fig.text(.10, .17, "公网健康接口 200 · 数据库 / API 健康 · 站点 200", fontsize=14, color=GREEN)
    fig.text(.10, .105, "应急恢复阶段已验证真实账号登录与会话读取均为 200；历史版本清理未重启业务容器。",
             fontsize=10, color=MUTED)
    fig.text(.10, .055, "图中数值为本次实际测量；保留目标不代表运行镜像或活跃构建缓存的总大小上限。",
             fontsize=10, color=MUTED)
    save(fig, "disk-recovery.png")


def retention_figure():
    fig = canvas("自动清理保留什么，何时执行", "发布成功后执行 · 每日定时任务兜底 · 两者使用同一部署锁", (13, 8))
    ax = fig.add_axes([.045, .10, .91, .70])
    ax.set(xlim=(-.03, 1.03), ylim=(0, 1))
    ax.axis("off")
    box(ax, .01, .73, .24, .20, "发布验收通过", "容器健康 + 公网版本验收\n原子更新 current 与镜像标签")
    box(ax, .385, .73, .24, .20, "部署锁 / deploy.lock", "与发布互斥\n记录两版实际 site / API 镜像", "#fff2dd")
    box(ax, .76, .73, .23, .20, "验证删除清单", "真实目录 / 无危险挂载\n保留所有容器引用的镜像")
    arrow(ax, (.25, .83), (.385, .83))
    arrow(ax, (.625, .83), (.76, .83))
    ax.text(.01, .62, "每日 04:00（北京时间）+ 随机延迟 ≤ 15 分钟", fontsize=11, color=MUTED)
    arrow(ax, (.31, .625), (.505, .73), color=MUTED)
    box(ax, .01, .25, .28, .25, "保留当前与上一版", "2 个发布目录\n两版实际使用的应用镜像", "#edf5f1")
    box(ax, .365, .25, .28, .25, "删除更早的发布产物", "旧 release / 无依赖的本站镜像\n未使用构建缓存保留目标 2GB", "#eaf2fa")
    box(ax, .72, .25, .27, .25, "独立持久化与第三方", "PostgreSQL 数据卷 / 证书 / 凭据\n第三方镜像不在清理范围", "#f1eef8")
    arrow(ax, (.875, .73), (.875, .57))
    ax.plot([.15, .875], [.57, .57], color=BLUE, lw=1.5)
    arrow(ax, (.15, .57), (.15, .50))
    arrow(ax, (.505, .57), (.505, .50))
    arrow(ax, (.855, .57), (.855, .50))
    ax.text(.01, .12, "映射缺失 / 路径异常 / Docker 查询失败 → 拒绝删除\n"
            "清理失败 → 明确报错并可重试，保留已经验收成功的服务",
            fontsize=12, color=MUTED, linespacing=1.8)
    fig.text(.055, .035, "实现依据：publish-ip.sh · cleanup-releases.py · dblog-cleanup.service / timer",
             fontsize=10, color=MUTED)
    save(fig, "retention-policy.png")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--font", default="/System/Library/Fonts/STHeiti Light.ttc")
    args = parser.parse_args()
    setup_font(args.font)
    data = json.loads((OUTPUT / "measurements.json").read_text())
    OUTPUT.mkdir(parents=True, exist_ok=True)
    cause_figure()
    consumers_figure(data)
    recovery_figure(data)
    retention_figure()


if __name__ == "__main__":
    main()
