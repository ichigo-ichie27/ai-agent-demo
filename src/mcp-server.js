import 'dotenv/config';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import https from 'https';
import http from 'http';
import { URL } from 'url';
import mysql from 'mysql2/promise';

/**
 * 真实服务集成的 MCP 服务器
 * 包含实际可用的外部 API 和数据库集成示例
 */
class MCPToolServer {
  constructor(config = {}) {
    this.config = config;

    this.server = new Server(
      {
        name: 'mcp-tools-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    // 数据库连接池
    this.mysqlPool = null;

    this.setupToolHandlers();
  }

  setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        // ============ 天气 API ============
        {
          name: 'get_real_weather',
          description: '获取真实天气数据（使用开放天气 API）',
          inputSchema: {
            type: 'object',
            properties: {
              city: { type: 'string', description: '城市名称（英文）' },
              country_code: {
                type: 'string',
                description: '国家代码（可选，如 CN, US）',
              },
            },
            required: ['city'],
          },
        },

        // ============ GitHub API ============
        {
          name: 'github_search_repos',
          description: '搜索 GitHub 仓库',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string', description: '搜索关键词' },
              sort: {
                type: 'string',
                enum: ['stars', 'forks', 'updated'],
                description: '排序方式',
                default: 'stars',
              },
              limit: {
                type: 'number',
                description: '返回结果数量',
                default: 5,
              },
            },
            required: ['query'],
          },
        },
        {
          name: 'github_get_repo_info',
          description: '获取 GitHub 仓库详细信息',
          inputSchema: {
            type: 'object',
            properties: {
              owner: { type: 'string', description: '仓库所有者' },
              repo: { type: 'string', description: '仓库名称' },
            },
            required: ['owner', 'repo'],
          },
        },

        // ============ MySQL 数据库 ============
        {
          name: 'mysql_query',
          description: '执行 MySQL 查询',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'SQL 查询语句' },
              params: {
                type: 'array',
                description: '查询参数（防止 SQL 注入）',
                items: { type: 'string' },
              },
            },
            required: ['query'],
          },
        },

        // =========== 访客预约信息 ===============
        {
          name: 'query_visitor_info',
          description: '查询指定用户的访客预约信息',
          inputSchema: {
            type: 'object',
            properties: {
              userName: { type: 'string', description: '用户姓名' }
            },
            required: ['userName'],
          }
        }
      ]
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        // 天气 API
        if (name === 'get_real_weather') return await this.handleRealWeather(args);

        // GitHub API
        if (name === 'github_search_repos') return await this.handleGithubSearch(args);
        if (name === 'github_get_repo_info') return await this.handleGithubRepoInfo(args);

        // 数据库
        if (name === 'mysql_query') return await this.handleMySQLQuery(args);
        
        // 查询访客预约信息
        if(name === 'query_visitor_info') return await this.handleQueryVisitorInfo(args);

        throw new Error(`未知工具: ${name}`);
      } catch (error) {
        return {
          content: [{ type: 'text', text: `错误: ${error.message}` }],
          isError: true,
        };
      }
    });
  }

  // ============ HTTP 请求辅助函数 ============

  async httpRequest(url, options = {}) {
    return new Promise((resolve, reject) => {
      const urlObj = new URL(url);
      const isHttps = urlObj.protocol === 'https:';
      const lib = isHttps ? https : http;

      const reqOptions = {
        hostname: urlObj.hostname,
        port: urlObj.port || (isHttps ? 443 : 80),
        path: urlObj.pathname + urlObj.search,
        method: options.method || 'GET',
        headers: options.headers || {},
        timeout: options.timeout || 10000,
      };

      const req = lib.request(reqOptions, (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            const json = JSON.parse(data);
            resolve({ statusCode: res.statusCode, data: json });
          } catch {
            resolve({ statusCode: res.statusCode, data: data });
          }
        });
      });

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('请求超时'));
      });

      if (options.body) {
        req.write(options.body);
      }

      req.end();
    });
  }

  // ============ 真实天气 API（使用 wttr.in，无需 API Key） ============

  async handleRealWeather(args) {
    const { city, country_code } = args;
    const location = country_code ? `${city},${country_code}` : city;

    try {
      // 使用 wttr.in 免费天气服务
      const url = `https://wttr.in/${encodeURIComponent(location)}?format=j1`;
      const result = await this.httpRequest(url);

      if (result.statusCode === 200 && result.data.current_condition) {
        const current = result.data.current_condition[0];
        const weather = {
          location: location,
          temperature: `${current.temp_C}°C / ${current.temp_F}°F`,
          condition: current.weatherDesc[0].value,
          humidity: `${current.humidity}%`,
          wind: `${current.windspeedKmph} km/h`,
          feelsLike: `${current.FeelsLikeC}°C`,
        };

        return {
          content: [{
            type: 'text',
            text: `天气信息 - ${location}:\n${JSON.stringify(weather, null, 2)}`,
          }],
        };
      }

      throw new Error('获取天气数据失败');
    } catch (error) {
      throw new Error(`天气 API 错误: ${error.message}`);
    }
  }

  // ============ GitHub API ============

  async handleGithubSearch(args) {
    const { query, sort = 'stars', limit = 5 } = args;

    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=${sort}&per_page=${limit}`;

    const result = await this.httpRequest(url, {
      headers: {
        'User-Agent': 'MCP-Server',
        Accept: 'application/vnd.github.v3+json',
      },
    });

    if (result.statusCode === 200) {
      const repos = result.data.items.map((repo) => ({
        name: repo.full_name,
        description: repo.description,
        stars: repo.stargazers_count,
        forks: repo.forks_count,
        language: repo.language,
        url: repo.html_url,
      }));

      return {
        content: [{
          type: 'text',
          text: `GitHub 搜索结果 (${query}):\n${JSON.stringify(repos, null, 2)}`,
        }],
      };
    }

    throw new Error('GitHub API 请求失败');
  }

  async handleGithubRepoInfo(args) {
    const { owner, repo } = args;
    const url = `https://api.github.com/repos/${owner}/${repo}`;

    const result = await this.httpRequest(url, {
      headers: {
        'User-Agent': 'MCP-Server',
        Accept: 'application/vnd.github.v3+json',
      },
    });

    if (result.statusCode === 200) {
      const info = {
        name: result.data.full_name,
        description: result.data.description,
        stars: result.data.stargazers_count,
        forks: result.data.forks_count,
        watchers: result.data.watchers_count,
        language: result.data.language,
        created: result.data.created_at,
        updated: result.data.updated_at,
        license: result.data.license?.name,
        url: result.data.html_url,
      };

      return {
        content: [{
          type: 'text',
          text: `仓库信息:\n${JSON.stringify(info, null, 2)}`,
        }],
      };
    }

    throw new Error('获取仓库信息失败');
  }

  // ============ MySQL 数据库 ============

  async handleMySQLQuery(args) {
    const { query, params = [] } = args;

    // 如果没有连接池，创建一个
    if (!this.mysqlPool) {
      if (!this.config.mysql) {
        return {
          content: [{
            type: 'text',
            text: '提示: 需要配置 MySQL 连接信息',
          }],
        };
      }

      this.mysqlPool = await mysql.createPool(this.config.mysql);
    }

    try {
      const [rows] = await this.mysqlPool.execute(query, params);
      return {
        content: [{
          type: 'text',
          text: `查询结果:\n${JSON.stringify(rows, null, 2)}`,
        }],
      };
    } catch (error) {
      throw new Error(`MySQL 查询错误: ${error.message}`);
    }
  }

  // 查询访客信息
  async handleQueryVisitorInfo(args) {
    const { userName } = args;
    const encodedName = encodeURIComponent(userName);
      const url = `http://localhost:8082/appointment/visitorRequest/getVisitorInfo/${encodedName}`;

      try {
        const result = await this.httpRequest(url);

        console.log('访客信息：', result)

      if(result.data.code === 200) {
        return {
          content: [{
            type: 'text',
            text: `访客信息:\n${JSON.stringify(result.data.data, null, 2)}`,
          }],
        };
      }
    }catch (error) {
      throw new Error(`获取访客信息失败: ${error.message}`);
    }
  }

  async start() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('MCP 服务器已启动');
  }

  async cleanup() {
    if (this.mysqlPool) {
      await this.mysqlPool.end();
    }
    if (this.mongoClient) {
      await this.mongoClient.close();
    }
  }

  // 添加这个方法到类中
  async testVisitorInfo() {
    console.log('\n=== 开始调试 query_visitor_info ===\n');
    
    // 测试正常情况
    try {
      console.log('测试1: 查询"柳森"');
      const result1 = await this.handleQueryVisitorInfo({ userName: '柳森' });
      console.log('结果:', JSON.stringify(result1, null, 2));
      
      if (result1.content && result1.content[0]) {
        console.log('\n格式化文本:');
        console.log(result1.content[0].text);
      }
    } catch (error) {
      console.error('测试1失败:', error);
    }
    
    
    console.log('\n=== 调试结束 ===\n');
  }
}

// 配置示例
const config = {
  mysql: process.env.MYSQL_HOST ? {
    host: process.env.MYSQL_HOST,
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE,
  } : null
};


const server = new MCPToolServer(config);

// 启动测试而不是MCP服务器
if (process.argv.includes('--test-visitor')) {
  (async () => {
    console.log('运行访客查询测试...');
    await server.testVisitorInfo();
    process.exit(0);
  })().catch(console.error);
} else {
  // 正常启动MCP服务器
  server.start().catch(console.error);
}

// server.start().catch(console.error);

// 优雅关闭
process.on('SIGINT', async () => {
  await server.cleanup();
  process.exit(0);
});
