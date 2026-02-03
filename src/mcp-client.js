import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawn } from 'child_process';

/**
 * MCP 客户端
 * 负责连接 MCP 服务器并调用工具
 */
export class MCPClient {
  constructor() {
    this.client = null;
    this.tools = [];
  }

  /**
   * 连接到 MCP 服务器
   */
  async connect() {
    // 启动 MCP 服务器进程
    const serverProcess = spawn('node', ['src/mcp-server.js'], {
      cwd: process.cwd(),
    });

    // 创建传输层
    const transport = new StdioClientTransport({
      command: 'node',
      args: ['src/mcp-server.js'],
    });

    // 创建客户端并连接
    this.client = new Client(
      {
        name: 'ai-agent-client',
        version: '1.0.0',
      },
      {
        capabilities: {},
      }
    );

    await this.client.connect(transport);
    console.log('✓ 已连接到 MCP 服务器');

    // 获取可用工具列表
    await this.loadTools();
  }

  /**
   * 加载可用工具列表
   */
  async loadTools() {
    const response = await this.client.listTools();
    this.tools = response.tools;
    console.log(`✓ 已加载 ${this.tools.length} 个工具:`, this.tools.map(t => t.name).join(', '));
  }

  /**
   * 获取工具列表（转换为 LLM 可用格式）
   */
  getToolsForLLM() {
    return this.tools.map(tool => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }));
  }

  /**
   * 调用工具
   */
  async callTool(name, args) {
    console.log(`→ 调用工具: ${name}`, args);
    const response = await this.client.callTool({ name, arguments: args });
    
    if (response.isError) {
      throw new Error(response.content[0]?.text || '工具执行失败');
    }
    
    const result = response.content[0]?.text || '';
    console.log(`← 工具结果: ${result}`);
    return result;
  }

  /**
   * 关闭连接
   */
  async close() {
    if (this.client) {
      await this.client.close();
    }
  }
}
