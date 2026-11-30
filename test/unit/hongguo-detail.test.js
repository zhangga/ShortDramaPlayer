const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  parseAppEpisodeList,
  parseEpisodeListHtml,
  parseSeriesMetaHtml,
  matchesSeriesIdField,
  mergeWebMeta,
} = require('../../src/server/native/hongguo');

test('matchesSeriesIdField accepts exact strings, safe integers, and 64-bit JSON-rounded numbers while rejecting mismatches', () => {
  const sid = '7688352674999176254';
  const rounded = JSON.parse(`{"series_id":${sid}}`).series_id;
  assert.notEqual(String(rounded), sid);
  assert.equal(matchesSeriesIdField(rounded, sid), true);
  assert.equal(matchesSeriesIdField(sid, sid), true);
  assert.equal(matchesSeriesIdField(123456, '123456'), true);
  assert.equal(matchesSeriesIdField(123457, '123456'), false);
  assert.equal(matchesSeriesIdField('7688352674999176255', sid), false);
  assert.equal(matchesSeriesIdField(7700000000000000000, sid), false);
});

test('parseAppEpisodeList handles 64-bit JSON series_id precision loss and extracts full episodes and metadata', () => {
  const sid = '7688352674999176254';
  const raw = `{
    "code": 0,
    "data": {
      "${sid}": {
        "video_data": {
          "series_id": ${sid},
          "series_id_str": "${sid}",
          "series_title": "总裁是我前女友",
          "series_cover": "https://p6-novel.byteimg.com/cover.jpg",
          "series_intro": "一段完整剧情简介",
          "episode_right_text": "全95集",
          "hot_score": 49694326,
          "followed_cnt": 1842361,
          "category_schema": "[{\\"name\\":\\"爱情\\"},{\\"name\\":\\"都市爱情\\"}]",
          "video_list": [
            { "vid": "7688396298524822590", "vid_index": 2, "series_id": "${sid}", "title": "第二集标题" },
            { "vid": "7688396347107445822", "vid_index": 1, "series_id": "${sid}", "title": "一段完整剧情简介" }
          ]
        }
      }
    }
  }`;
  const result = parseAppEpisodeList(JSON.parse(raw), sid);
  assert.equal(result.series_id, sid);
  assert.equal(result.series_title, '总裁是我前女友');
  assert.equal(result.total, 2);
  assert.equal(result.source, 'app');
  assert.equal(result.intro, '一段完整剧情简介');
  assert.equal(result.episode_label, '全95集');
  assert.deepEqual(result.tags, ['爱情', '都市爱情']);
  assert.equal(result.social_info?.hot_text, '4969万热度');
  assert.equal(result.social_info?.favorite_count, '1842361');
  assert.deepEqual(result.episodes.map(ep => ep.vid_index), [1, 2]);
  assert.equal(result.episodes[0].vid, '7688396347107445822');
  assert.equal(result.episodes[0].title, '');
  assert.equal(result.episodes[1].title, '第二集标题');
});

test('parseAppEpisodeList rejects mismatched series identity or malformed vids', () => {
  const sid = '7688352674999176254';
  const basePayload = () => ({
    code: 0,
    data: {
      [sid]: {
        video_data: {
          series_id: Number(sid),
          series_id_str: sid,
          series_title: '测试剧',
          video_list: [{ vid: '7688396347107445822', vid_index: 1, series_id: sid }],
        },
      },
    },
  });

  const wrongStr = basePayload();
  wrongStr.data[sid].video_data.series_id_str = '7688352674999176255';
  assert.throws(() => parseAppEpisodeList(wrongStr, sid), /剧集与请求不一致/);

  const wrongEpSid = basePayload();
  wrongEpSid.data[sid].video_data.video_list[0].series_id = '9999999999999999999';
  assert.throws(() => parseAppEpisodeList(wrongEpSid, sid), /其他剧集的分集/);

  const badVid = basePayload();
  badVid.data[sid].video_data.video_list[0].vid = 'v1_obfuscated';
  assert.throws(() => parseAppEpisodeList(badVid, sid), /分集数据异常/);

  const missingKey = { code: 0, data: { '9999999': basePayload().data[sid] } };
  assert.throws(() => parseAppEpisodeList(missingKey, sid), /剧集与请求不一致/);
});

test('parseSeriesMetaHtml extracts celebrities and social info even when web vid_list uses v1_ tokens', () => {
  const sid = '7710503618658454553';
  const routerData = {
    loaderData: {
      detail_page: {
        isSuccess: true,
        series_id: sid,
        seriesDetail: {
          series_id: sid,
          series_name: '温夜潮湿',
          series_cover: 'https://example.com/cover.jpg',
          series_intro: '简介',
          tags: ['都市', '情感'],
          episode_right_text: '全80集',
          vid_list: ['v1_abc123', 'v1_def456'],
          celebrities: [
            { celebrity_id: '7377326069864486169', nickname: '黄云云', avatar: 'https://example.com/a.jpg', sub_title: '饰 温薏' },
          ],
        },
        seriesSocialInfo: {
          rating: 9.4,
          rating_count: '3200',
          hot_score_data: { text: '6448万热度' },
          series_like_count: '100000',
          series_favorite_count: '50000',
        },
      },
    },
  };
  const html = `<script>window._ROUTER_DATA = ${JSON.stringify(routerData)};</script>`;

  assert.throws(() => parseEpisodeListHtml(html, sid), /官网分集数据异常/);

  const meta = parseSeriesMetaHtml(html, sid);
  assert.equal(meta.series_title, '温夜潮湿');
  assert.equal(meta.celebrities.length, 1);
  assert.equal(meta.celebrities[0].name, '黄云云');
  assert.equal(meta.social_info?.rating, 9.4);
  assert.equal(meta.social_info?.hot_text, '6448万热度');

  const appData = {
    series_id: sid,
    series_title: '温夜潮湿',
    cover: 'https://p6-novel.byteimg.com/cover.jpg',
    total: 80,
    episodes: [{ vid: '7710503618658454554', vid_index: 1, title: '', series_id: sid, series_title: '温夜潮湿', cover: '' }],
    intro: '',
    tags: ['爱情'],
    episode_label: '全80集',
    social_info: { rating: null, rating_count: '', hot_text: '6448万热度', like_count: '', favorite_count: '50000' },
    celebrities: [],
    source: 'app',
  };
  const merged = mergeWebMeta(appData, meta);
  assert.equal(merged.episodes.length, 1);
  assert.equal(merged.celebrities[0].actor_id, '7377326069864486169');
  assert.equal(merged.social_info?.rating, 9.4);
  assert.deepEqual(merged.tags, ['都市', '情感']);
  assert.equal(mergeWebMeta(appData, null), appData);
});
