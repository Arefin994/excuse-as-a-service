# Setup Instructions

## Environment Configuration

Create a `.env` file in the root directory with the following content:

```
GEMINI_API_KEY= Use your Own API Key ^__^
GEMINI_MODEL=gemini-1.5-flash || gemini-2.0-flash || or any other models
PORT=3000
```

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```

2. Create `.env` file with your Gemini API key (see above)

3. Start the server:
   ```bash
   npm start
   ```

4. Test the API:
   ```bash
   curl "http://localhost:3000/excuse?context=office&urgency=high&tone=professional"
   ```

## Your Gemini API Details

- **API Key**: AIzaSyAsFk7oco_D9sd9Vff6D7fu4Xe7KO89MNk
- **Project Name**: Excuse-as-a-service
- **Project Number**: 103025236268
- **Project ID**: projects/103025236268

The API is now configured to use Google Gemini instead of OpenAI!

