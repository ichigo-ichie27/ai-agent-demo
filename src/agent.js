import OpenAI from 'openai';
import { MCPClient } from './mcp-client.js';

/**
 * AI Agent 核心类
 * 整合 LLM 和 MCP 工具，实现完整的 Agent 功能
 */
export class AIAgent {
  constructor(config = {}) {
    const {
      baseURL = 'http://localhost:11434/v1',  // Ollama 默认地址
      model = 'qwen2.5:latest',  // 默认使用 qwen2.5（推荐用于工具调用）
      apiKey = 'ollama',  // Ollama 不需要真实的 API Key，但 SDK 要求提供
    } = config;

    // Ollama 使用 OpenAI 兼容的接口
    this.client = new OpenAI({
      apiKey: apiKey,
      baseURL: baseURL,
    });
    
    this.model = model;
    this.mcpClient = new MCPClient();
    this.conversationHistory = [];
    this.maxIterations = 10;
    this.currentStream = null; // 用于存储当前流
    
    console.log(`📍 连接到 Ollama: ${baseURL}`);
    console.log(`🤖 使用模型: ${model}`);
  }

  /**
   * 初始化 Agent
   */
  async initialize() {
    // 测试 Ollama 连接
    try {
      await this.testConnection();
      await this.mcpClient.connect();
      console.log('✓ AI Agent (Ollama) 初始化完成\n');
    } catch (error) {
      console.error('❌ Ollama 连接失败:', error.message);
      console.log('\n💡 请确保:');
      console.log('   1. Ollama 已安装并运行 (ollama serve)');
      console.log('   2. 模型已下载 (ollama pull qwen2.5)');
      console.log('   3. Ollama 地址正确 (默认: http://localhost:11434)');
      throw error;
    }
  }

  /**
   * 测试 Ollama 连接
   */
  async testConnection() {
    try {
      console.log('→ 测试 Ollama 连接...');
      
      // 尝试发送一个简单请求
      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 10,
      });
      
      console.log('✓ Ollama 连接成功');
      return true;
    } catch (error) {
      if (error.message.includes('ECONNREFUSED')) {
        throw new Error('无法连接到 Ollama 服务器，请确保 Ollama 正在运行');
      }
      throw error;
    }
  }

  /**
   * 处理用户消息（主循环）- 流式版本
   * @param {string} userMessage - 用户消息
   * @param {Object} callbacks - 回调函数
   * @param {Function} callbacks.onText - 文本流回调 (delta, fullText)
   * @param {Function} callbacks.onToolCall - 工具调用回调
   * @param {Function} callbacks.onComplete - 完成回调 (finalText)
   * @param {Function} callbacks.onError - 错误回调
   */
  async chat(userMessage, callbacks = {}) {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`用户: ${userMessage}`);
    console.log('='.repeat(60));

    // 添加用户消息到历史
    this.conversationHistory.push({
      role: 'user',
      content: userMessage,
    });

    let iteration = 0;
    let fullResponse = '';
    let shouldContinue = true;

    // Agent 循环 - 流式版本
    while (iteration < this.maxIterations && shouldContinue) {
      iteration++;
      console.log(`\n--- 迭代 ${iteration} ---`);

      // 调用 LLM（流式）
      const response = await this.callLLMStream(callbacks);
      
      if (response.finishReason === 'stop') {
        // 最终回复完成
        shouldContinue = false;
        if (callbacks.onComplete) {
          callbacks.onComplete(fullResponse);
        }
      } else if (response.finishReason === 'tool_calls') {
        // 有工具调用，需要执行
        await this.executeTools(response.toolCalls, callbacks);
        // 继续循环
        shouldContinue = true;
      } else {
        // 其他情况，停止循环
        shouldContinue = false;
      }
    }

    if (iteration >= this.maxIterations) {
      console.log('\n⚠️  达到最大迭代次数');
    }

    return fullResponse;
  }

  /**
   * 调用 Ollama LLM - 流式版本
   */
  async callLLMStream(callbacks) {
    const tools = this.convertToolsToOpenAIFormat();

    console.log(`→ 调用 Ollama (${this.model})... [流式]`);
    
    try {
      const stream = await this.client.chat.completions.create({
        model: this.model,
        messages: this.conversationHistory,
        tools: tools.length > 0 ? tools : undefined,
        tool_choice: tools.length > 0 ? 'auto' : undefined,
        temperature: 0.7,
        stream: true, // 启用流式
      });

      this.currentStream = stream;
      
      let fullContent = '';
      let finishReason = null;
      let toolCalls = [];
      let currentToolCall = null;

      // 处理流式响应
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta;
        
        if (!delta) continue;

        // 处理文本内容
        if (delta.content) {
          fullContent += delta.content;
          if (callbacks.onText) {
            callbacks.onText(delta.content, fullContent);
          }
        }

        // 处理工具调用
        if (delta.tool_calls && delta.tool_calls.length > 0) {
          for (const toolCallDelta of delta.tool_calls) {
            const index = toolCallDelta.index;
            
            // 如果是新的工具调用
            if (!toolCalls[index]) {
              toolCalls[index] = {
                id: '',
                type: 'function',
                function: {
                  name: '',
                  arguments: '',
                },
              };
            }

            // 累积工具调用数据
            if (toolCallDelta.id) {
              toolCalls[index].id += toolCallDelta.id;
            }
            
            if (toolCallDelta.function?.name) {
              toolCalls[index].function.name += toolCallDelta.function.name;
            }
            
            if (toolCallDelta.function?.arguments) {
              toolCalls[index].function.arguments += toolCallDelta.function.arguments;
            }
          }
        }

        // 记录完成原因
        if (chunk.choices[0]?.finish_reason) {
          finishReason = chunk.choices[0].finish_reason;
        }
      }

      // 清空当前流
      this.currentStream = null;

      // 添加助手消息到历史
      const assistantMessage = {
        role: 'assistant',
        content: fullContent,
      };

      if (toolCalls.length > 0) {
        assistantMessage.tool_calls = toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.function.name,
            arguments: tc.function.arguments,
          },
        }));
      }

      this.conversationHistory.push(assistantMessage);

      console.log(`← Ollama 响应完成 (finish_reason: ${finishReason})`);

      return {
        content: fullContent,
        toolCalls: toolCalls.length > 0 ? assistantMessage.tool_calls : [],
        finishReason,
      };

    } catch (error) {
      console.error('❌ Ollama 调用失败:', error.message);
      
      // 如果是工具调用相关错误，可能是模型不支持
      if (error.message.includes('tool') || error.message.includes('function')) {
        console.log('\n⚠️  当前模型可能不支持工具调用');
        console.log('💡 推荐使用支持工具调用的模型:');
        console.log('   - qwen2.5 (推荐)');
        console.log('   - llama3.1 或更新版本');
        console.log('   - mistral');
      }
      
      if (callbacks.onError) {
        callbacks.onError(error);
      }
      throw error;
    }
  }

  /**
   * 将 MCP 工具格式转换为 OpenAI 格式
   */
  convertToolsToOpenAIFormat() {
    const mcpTools = this.mcpClient.getToolsForLLM();
    
    return mcpTools.map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.input_schema,
      },
    }));
  }

  /**
   * 执行工具调用
   */
  async executeTools(toolCalls, callbacks) {
    console.log(`→ 执行 ${toolCalls.length} 个工具调用...`);
    
    const toolMessages = [];

    for (const toolCall of toolCalls) {
      const { id, function: func } = toolCall;
      const { name, arguments: argsStr } = func;

      try {
        // 解析参数
        const args = JSON.parse(argsStr);

        // 通知回调有工具调用
        if (callbacks.onToolCall) {
          callbacks.onToolCall(name, args);
        }

        // 调用 MCP 工具
        const result = await this.mcpClient.callTool(name, args);

        toolMessages.push({
          role: 'tool',
          tool_call_id: id,
          content: result,
        });

        console.log(`✓ 工具调用完成: ${name}`);
      } catch (error) {
        console.error(`✗ 工具调用失败: ${error.message}`);
        toolMessages.push({
          role: 'tool',
          tool_call_id: id,
          content: `错误: ${error.message}`,
        });
      }
    }

    // 将工具结果添加到历史
    this.conversationHistory.push(...toolMessages);
  }

  /**
   * 停止当前的流式响应
   */
  async stopStream() {
    if (this.currentStream) {
      console.log('⏹️  停止当前流式响应...');
      // 实际上我们需要中断流，但 OpenAI SDK 没有直接的停止方法
      // 我们可以通过其他方式中断，比如记录一个标志
      this.currentStream = null;
    }
  }

  /**
   * 清理资源
   */
  async cleanup() {
    await this.stopStream();
    await this.mcpClient.close();
    console.log('\n✓ Agent (Ollama) 已关闭');
  }
}