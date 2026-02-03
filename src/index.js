import 'dotenv/config';
import { AIAgent } from './agent.js';
import * as readline from 'readline';

/**
 * 主程序入口 - Ollama 本地模型版本（流式输出）
 */
async function main() {
  console.log('🤖 AI Agent with Ollama (本地模型) - 流式输出\n');

  // Ollama 配置
  const config = {
    baseURL: process.env.OLLAMA_BASE_URL || 'http://localhost:11434/v1',
    model: process.env.OLLAMA_MODEL || 'qwen2.5:latest',
    apiKey: 'ollama', // Ollama 不需要真实的 API Key
  };

  console.log('⚙️  配置信息:');
  console.log(`   地址: ${config.baseURL}`);
  console.log(`   模型: ${config.model}`);
  console.log('');

  // 创建并初始化 Agent
  const agent = new AIAgent(config);
  
  try {
    await agent.initialize();
  } catch (error) {
    console.error('\n初始化失败，程序退出');
    process.exit(1);
  }

  // 交互模式
  await interactiveMode(agent);
}

/**
 * 交互式模式 - 流式输出版本
 */
async function interactiveMode(agent) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  console.log('\n进入交互模式 (输入 "exit" 退出, 输入 "stop" 停止当前响应)\n');

  const askQuestion = () => {
    rl.question('\n你: ', async (input) => {
      if (input.trim().toLowerCase() === 'exit') {
        rl.close();
        await agent.cleanup();
        return;
      }

      if (input.trim().toLowerCase() === 'stop') {
        await agent.stopStream();
        askQuestion();
        return;
      }

      if (input.trim()) {
        let fullResponse = '';
        let isFirstChunk = true;
        
        // 开始新的对话行
        process.stdout.write('\nAI: ');
        
        await agent.chat(input.trim(), {
          onText: (delta, fullText) => {
            // 流式输出每个增量
            process.stdout.write(delta);
            fullResponse = fullText;
          },
          onToolCall: (toolName, args) => {
            // 工具调用时的处理
            if (isFirstChunk) {
              process.stdout.write('\n');
              isFirstChunk = false;
            }
            console.log(`\n🛠️  调用工具: ${toolName}`);
            console.log(`   参数: ${JSON.stringify(args, null, 2)}`);
          },
          onComplete: (finalText) => {
            // 响应完成
            console.log('\n'); // 换行
          },
          onError: (error) => {
            console.error(`\n❌ 错误: ${error.message}`);
          },
        });
      }

      askQuestion();
    });
  };

  askQuestion();
}

// 运行主程序
main().catch(console.error);