# 月球买房（Estate）设计

在真实月面地图上圈地、按科学定价、领一张房产证。娱乐产品：依据《外层空间条约》，月球土地不具备任何法律产权，证书仅具浪漫效力。

## 产品思路

核心闭环四步：

1. **看地**：打开即真实月球，已售地块渲染在球面上，日照晨昏线实时变化。
2. **圈地**：l7-draw 自由绘制任意多边形，形状与大小不限（单套上限为全月表 1%），形状即表达。
3. **定价**：出证时锁定快照，永不改价。因子：
   - 日照时长（核心因子）：astronomy-engine 计算一个朔望月内的日照占比，极区永昼峰为顶级地段；
   - 地景朝向：正对地球的可见面加价；
   - 文脉地段：距阿波罗着陆点的距离。
4. **持有**：「我的月球房产」列表实时显示每块地昼夜状态，日出倒计时，地块命名。

## 核心技术流程

```
l7-draw 绘制任意多边形
  → 计算：球面面积 + 日照时长（astronomy-engine）+ S2 covering（maxCells=64）
  → 判重：编号集合求交集，命中候选后用真实多边形精确相交排除误报
  → 通过后写入 IndexedDB（plots / plot_cells / certificates）
  → L7 polygon 图层渲染已售地块
  → Canvas 渲染房产证图片
```

要点：

- **绘制**：l7-draw Polygon 模式，球面点击采点、闭合，形状零限制。
- **S2 只是索引**：地块原始坐标完整存于 `plots.polygon`；S2 编号仅用于判重与空间查询。covering 是边界的超集，编号冲突只意味着「可能重叠」，最终裁决用多边形精确相交——永不漏判。
- **粒度**：`coverRegion(polygon, maxCells=64)`，算法自动混合层级，任意大小地块产出固定上限的编号数。
- **视野查询**：主表包围盒四个 BETWEEN，只拉当前视野内的地块。

## 数据设计

三张表，浏览器版为 IndexedDB 三个 objectStore，结构与 SQL 版一致；未来替换为关系数据库时前端零改动。

```sql
-- 1. 地块主表：身份 + 几何
CREATE TABLE plots (
  id          TEXT PRIMARY KEY,  -- 房产证编号，如 MOON-2026-0347，全局唯一
  name        TEXT,              -- 地块名称，用户自定义
  gate        TEXT,              -- 门牌号：质心经纬度，如 N12.5° E30.3°
  center_lat  REAL,              -- 质心纬度（度）
  center_lng  REAL,              -- 质心经度（度）
  min_lat     REAL,              -- 包围盒最小纬度（度），视野查询用
  max_lat     REAL,              -- 包围盒最大纬度（度），视野查询用
  min_lng     REAL,              -- 包围盒最小经度（度），视野查询用
  max_lng     REAL,              -- 包围盒最大经度（度），视野查询用
  polygon     TEXT,              -- 地块边界 GeoJSON 坐标串，渲染和出证用
  area_km2    REAL,              -- 球面面积（平方公里），定价因子之一
  created_at  INTEGER,           -- 购买时间（毫秒时间戳）
  owner_id    TEXT               -- 所有者标识；本地版为设备标识，多用户版接账号
);

-- 2. S2 编号子表：空间索引 + 判重，一块地多行
CREATE TABLE plot_cells (
  plot_id     TEXT,              -- 所属地块，关联 plots.id
  cell_id     TEXT,              -- 该地块覆盖的一个 S2 网格编号
  PRIMARY KEY (plot_id, cell_id)
);
CREATE UNIQUE INDEX idx_cell ON plot_cells(cell_id, plot_id);  -- 编号有交集即重叠

-- 3. 证书表：定价快照，出证时锁定，重开证书留历史
CREATE TABLE certificates (
  id          TEXT PRIMARY KEY,  -- 证书流水号，重开证书生成新流水号
  plot_id     TEXT,              -- 关联 plots.id
  sunlight    REAL,              -- 出证时的日照时长占比（0~1）
  price_total REAL,              -- 出证时锁定的总价（元），不随后续定价模型变化
  issued_at   INTEGER            -- 出证时间（毫秒时间戳）
);

CREATE INDEX idx_bbox ON plots(min_lat, max_lat, min_lng, max_lng);  -- 视野范围查询
```

存储层接口固定为四个方法，两套实现语义一致：

- `add(plot)` / `remove(id)` / `getById(id)` / `queryByBBox(bbox)`

## 模块划分

新增 `estate` 模块，不碰现有日照与底图代码：

- `estate/storage`：存储层（IndexedDB 实现 + 接口定义）
- `estate/geo`：地块计算（球面面积、日照、S2 covering）
- `estate/draw`：绘制交互（l7-draw 集成）
- `estate/certificate`：出证渲染（Canvas）

## 边界（本期不做）

- 后端、账号体系、全球账本——存储接口已预留，待有真实需求再上；
- PostGIS / R-tree——S2 编号 + 普通索引已覆盖全部查询场景；
- 交易市场、虚拟货币。
